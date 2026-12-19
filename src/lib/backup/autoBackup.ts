/**
 * Foreground automatic backup scheduler. It reuses the ordinary backup container and
 * destination adapters, then runs only while Reelly? can stay on screen. Browsers may
 * upload to direct Azure; device-file destinations are available in the Android app.
 */
import { BUILD_ID } from '../build';
import { readCloudConnection, subscribeCloudConnection, uploadAzureBlob } from '../cloud/storage/cloudStorage';
import { syncNativeLibrary } from '../library/libraryMirror';
import { holdWakeLock } from '../platform/device';
import { isAbortError } from '../shared/abort';
import { errorMessage } from '../shared/errors';
import { isNativeApp } from '../shared/util';
import { flushSaveChecked, toast } from '../../state/editor/store';
import { BlobSink, backupFileName, writeBackup, type BackupSummary } from './backup';
import { appStore } from './backupStore';
import { markBackedUp, readLastBackup, subscribeBackupChanges } from './backupReminder';
import {
  autoBackupDue,
  readAutoBackupSettings,
  subscribeAutoBackupSettings,
} from './autoBackupSettings';
import { claimBackupActivity } from './backupActivity';

const CHECK_MS = 60 * 1000;
const UNAVAILABLE_RETRY_MS = 60 * 1000;
const FAILURE_RETRY_MS = 60 * 60 * 1000;

export type AutomaticBackupResult =
  | { kind: 'disabled' }
  | { kind: 'not-due' }
  | { kind: 'busy' }
  | { kind: 'offline' }
  | { kind: 'unavailable'; message: string }
  | { kind: 'saved'; where: string; summary: BackupSummary };

export interface AutomaticBackupOptions {
  now?: number;
  signal?: AbortSignal;
  onStart?: () => void;
}

/**
 * Performs one due schedule run. Validation happens before a potentially large archive is
 * assembled, and the shared activity claim prevents overlap with manual backup/restore work.
 */
export async function runAutomaticBackupIfDue(options: AutomaticBackupOptions = {}): Promise<AutomaticBackupResult> {
  const settings = readAutoBackupSettings();
  if (!settings.enabled) return { kind: 'disabled' };
  const now = options.now ?? Date.now();
  if (!autoBackupDue(settings, readLastBackup(), now)) return { kind: 'not-due' };

  const releaseActivity = claimBackupActivity('automatic');
  if (!releaseActivity) return { kind: 'busy' };

  let releaseWakeLock = () => {};
  try {
    let cloud = null;
    if (settings.destination === 'cloud') {
      cloud = readCloudConnection(now);
      if (!cloud) {
        return {
          kind: 'unavailable',
          message: 'Automatic backup is waiting for a direct Azure storage connection. Reconnect it in Settings.',
        };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return { kind: 'offline' };
    } else if (!isNativeApp()) {
      return {
        kind: 'unavailable',
        message: 'Automatic backups to this device need the Android app. Connect direct Azure storage, or turn automatic backups off.',
      };
    }

    options.onStart?.();
    releaseWakeLock = holdWakeLock();
    await flushSaveChecked();
    // The Android startup recovery merge can add local records after the app first opens.
    // Await the same serialized mirror job so an automatic archive cannot beat that merge.
    await syncNativeLibrary({ signal: options.signal });
    const sink = new BlobSink();
    const summary = await writeBackup(appStore, sink, {
      files: true,
      build: BUILD_ID,
      signal: options.signal,
    });
    const blob = sink.toBlob();
    const name = backupFileName(true);
    let where: string;
    if (cloud) {
      const result = await uploadAzureBlob(cloud, blob, name, {
        folder: 'backups',
        signal: options.signal,
      });
      where = `${cloud.account}/${cloud.container}/${result.blobName}`;
    } else {
      const { nativeSave } = await import('../platform/native');
      where = await nativeSave(blob, `Backups/${name}`, { signal: options.signal });
    }
    markBackedUp();
    return { kind: 'saved', where, summary };
  } finally {
    releaseWakeLock();
    releaseActivity();
  }
}

let stopCurrent: (() => void) | null = null;

/**
 * Starts one page-level scheduler. It checks at startup, on resume/connectivity changes, and
 * periodically; long work remains foreground-only and never runs concurrently with another job.
 */
export function startAutomaticBackupScheduler(): () => void {
  stopCurrent?.();
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};

  const controller = new AbortController();
  let checking = false;
  let retryAt = 0;
  let unavailableNotice = '';
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const check = async () => {
    if (checking || stopped || controller.signal.aborted || document.visibilityState === 'hidden' || Date.now() < retryAt) return;
    checking = true;
    try {
      const result = await runAutomaticBackupIfDue({
        signal: controller.signal,
        onStart: () => toast('Automatic backup started. Keep Reelly? open until it finishes.', 'info'),
      });
      if (result.kind === 'saved') {
        unavailableNotice = '';
        toast(`Automatic backup saved to ${result.where}`, 'success');
      } else if (result.kind === 'unavailable' || result.kind === 'offline') {
        retryAt = Date.now() + UNAVAILABLE_RETRY_MS;
        const message = result.kind === 'unavailable'
          ? result.message
          : 'Automatic backup is waiting for an internet connection.';
        if (message !== unavailableNotice) {
          unavailableNotice = message;
          toast(message, 'info');
        }
      }
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) return;
      console.error('Automatic backup failed', error);
      retryAt = Date.now() + FAILURE_RETRY_MS;
      toast(`Automatic backup failed. ${errorMessage(error)}`, 'error');
    } finally {
      checking = false;
    }
  };

  const changed = () => {
    retryAt = 0;
    unavailableNotice = '';
    void check();
  };
  const visible = () => {
    if (document.visibilityState !== 'hidden') changed();
  };
  const stopSettings = subscribeAutoBackupSettings(changed);
  const stopBackup = subscribeBackupChanges(changed);
  const stopCloud = subscribeCloudConnection(changed);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('online', changed);
  timer = setInterval(() => void check(), CHECK_MS);
  void check();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    controller.abort();
    if (timer !== null) clearInterval(timer);
    stopSettings();
    stopBackup();
    stopCloud();
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('online', changed);
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}

