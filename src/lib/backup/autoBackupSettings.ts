/** Device-local preferences for automatic portable backups. */
export const AUTO_BACKUP_SETTINGS_KEY = 'rf-auto-backup';
export const AUTO_BACKUP_CHANGED_EVENT = 'reelforge:auto-backup-changed';
export const AUTO_BACKUP_DAY_MS = 24 * 60 * 60 * 1000;
export const AUTO_BACKUP_INTERVALS = [1, 3, 7, 14, 30] as const;

export type AutoBackupIntervalDays = typeof AUTO_BACKUP_INTERVALS[number];
export type AutoBackupDestination = 'device' | 'cloud';

export interface AutoBackupSettings {
  enabled: boolean;
  intervalDays: AutoBackupIntervalDays;
  destination: AutoBackupDestination;
}

export const DEFAULT_AUTO_BACKUP_SETTINGS: Readonly<AutoBackupSettings> = {
  enabled: false,
  intervalDays: 7,
  destination: 'device',
};

let revision = 0;

const isInterval = (value: unknown): value is AutoBackupIntervalDays =>
  typeof value === 'number' && (AUTO_BACKUP_INTERVALS as readonly number[]).includes(value);

/** Validates persisted or restored-looking values before they can schedule work. */
export function parseAutoBackupSettings(raw: string | null): AutoBackupSettings | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const stored = value as Record<string, unknown>;
    if (
      stored.version !== 1 ||
      typeof stored.enabled !== 'boolean' ||
      !isInterval(stored.intervalDays) ||
      (stored.destination !== 'device' && stored.destination !== 'cloud')
    ) {
      return null;
    }
    return {
      enabled: stored.enabled,
      intervalDays: stored.intervalDays,
      destination: stored.destination,
    };
  } catch {
    return null;
  }
}

/** Reads the current preference, treating blocked or corrupt storage as automatic backups being off. */
export function readAutoBackupSettings(): AutoBackupSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_AUTO_BACKUP_SETTINGS };
  try {
    return parseAutoBackupSettings(localStorage.getItem(AUTO_BACKUP_SETTINGS_KEY)) ?? { ...DEFAULT_AUTO_BACKUP_SETTINGS };
  } catch {
    return { ...DEFAULT_AUTO_BACKUP_SETTINGS };
  }
}

function notifyChanged(): void {
  revision++;
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(AUTO_BACKUP_CHANGED_EVENT));
  }
}

/** Persists a complete validated schedule and notifies this page's scheduler and settings. */
export function saveAutoBackupSettings(settings: AutoBackupSettings): void {
  const raw = JSON.stringify({
    version: 1,
    enabled: settings.enabled,
    intervalDays: settings.intervalDays,
    destination: settings.destination,
  });
  if (!parseAutoBackupSettings(raw)) throw new TypeError('Invalid automatic backup settings.');
  if (typeof localStorage === 'undefined') throw new Error('Site storage is unavailable.');
  localStorage.setItem(AUTO_BACKUP_SETTINGS_KEY, raw);
  notifyChanged();
}

/** Stable React subscription snapshot for setting changes in this or another tab. */
export const autoBackupSettingsRevision = (): number => revision;

/** Subscribes to schedule changes made here and through browser storage events. */
export function subscribeAutoBackupSettings(listener: () => void): () => void {
  if (
    typeof window === 'undefined' ||
    typeof window.addEventListener !== 'function' ||
    typeof window.removeEventListener !== 'function'
  ) {
    return () => {};
  }
  const changed = (event: StorageEvent) => {
    if (event.key !== AUTO_BACKUP_SETTINGS_KEY) return;
    revision++;
    listener();
  };
  window.addEventListener(AUTO_BACKUP_CHANGED_EVENT, listener);
  window.addEventListener('storage', changed);
  return () => {
    window.removeEventListener(AUTO_BACKUP_CHANGED_EVENT, listener);
    window.removeEventListener('storage', changed);
  };
}

/** Whether the elapsed interval has made an enabled schedule ready to run. */
export function autoBackupDue(
  settings: AutoBackupSettings,
  lastBackupAt: number | null,
  now: number,
): boolean {
  if (!settings.enabled) return false;
  if (lastBackupAt === null) return true;
  if (lastBackupAt > now) return true;
  return now - lastBackupAt >= settings.intervalDays * AUTO_BACKUP_DAY_MS;
}

/** User-facing cadence text shared by settings summaries and controls. */
export function autoBackupIntervalLabel(intervalDays: AutoBackupIntervalDays): string {
  if (intervalDays === 1) return 'Every day';
  return `Every ${intervalDays} days`;
}

