import type { CloudConnection } from '../authentication/cloudAccess';
import type { CloudFile } from '../storage/cloudStorage';

export interface CloudActivity {
  downloadedAt?: number;
  projectCreatedAt?: number;
}

/** Source identity deliberately excludes SAS tokens and other connection credentials. */
export function cloudActivityKey(connection: CloudConnection, file: CloudFile): string {
  const library = connection.provider === 'streamstudio-library';
  const url = new URL(library ? connection.serviceAddress : connection.containerUrl);
  return `rf-cloud-activity:${JSON.stringify([
    connection.provider, url.origin, url.pathname.replace(/\/+$/, ''),
    library ? connection.tenantId : '', file.path, file.size, file.modified,
  ])}`;
}

export function readCloudActivity(key: string): CloudActivity {
  const saved = localStorage.getItem(key);
  if (saved === null) return {};
  const value: unknown = JSON.parse(saved);
  if (typeof value !== 'object' || value === null) throw new Error('Invalid local cloud activity');
  const downloadedAt = 'downloadedAt' in value ? value.downloadedAt : undefined;
  const projectCreatedAt = 'projectCreatedAt' in value ? value.projectCreatedAt : undefined;
  const activity: CloudActivity = {};
  if (downloadedAt !== undefined) {
    if (typeof downloadedAt !== 'number' || !Number.isFinite(downloadedAt)) throw new Error('Invalid local cloud activity');
    activity.downloadedAt = downloadedAt;
  }
  if (projectCreatedAt !== undefined) {
    if (typeof projectCreatedAt !== 'number' || !Number.isFinite(projectCreatedAt)) throw new Error('Invalid local cloud activity');
    activity.projectCreatedAt = projectCreatedAt;
  }
  return activity;
}

export function recordCloudActivity(key: string, action: keyof CloudActivity): CloudActivity {
  const activity = { ...readCloudActivity(key), [action]: Date.now() };
  localStorage.setItem(key, JSON.stringify(activity));
  return activity;
}
