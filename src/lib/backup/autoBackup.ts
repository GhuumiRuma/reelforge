/**
 * Foreground automatic backup scheduler. It reuses the ordinary backup container and
 * destination adapters, then runs only while Reelly? can stay on screen. Browsers may
 * upload to direct Azure; device-file destinations are available in the Android app.
 */
import { BUILD_ID } from '../build';
import { readCloudConnection, subscribeCloudConnection, uploadAzureBlobAt } from '../cloud/storage/cloudStorage';
import { syncNativeLibrary } from '../library/libraryMirror';
import { holdWakeLock } from '../platform/device';
import { abortError, isAbortError, throwIfAborted } from '../shared/abort';
import { errorMessage } from '../shared/errors';
import { isNativeApp } from '../shared/util';
import { flushSaveChecked, toast } from '../../state/editor/store';
import { BlobSink, writeBackup, type BackupSummary } from './backup';
import { appStore } from './backupStore';
import { markScheduledBackedUp, readLastScheduledBackup, subscribeBackupChanges } from './backupReminder';
import {
  autoBackupDue,
  readAutoBackupSettings,
  subscribeAutoBackupSettings,
  type AutoBackupSettings,
} from './autoBackupSettings';
import { claimBackupActivity } from './backupActivity';
import {
  automaticBackupCloudPath,
  automaticBackupFileName,
  retainNativeAutomaticBackups,
  type AutomaticBackupRetentionResult,
} from './autoBackupRetention';

const CHECK_MS = 60 * 1000;
const UNAVAILABLE_RETRY_MS = 60 * 1000;
const FAILURE_RETRY_MS = 60 * 60 * 1000;

export type AutomaticBackupResult =
  | { kind: 'disabled' }
  | { kind: 'not-due' }
  | { kind: 'busy' }
  | { kind: 'offline' }
  | { kind: 'unavailable'; message: string }
  | { kind: 'saved'; where: string; summary: BackupSummary; retention?: AutomaticBackupRetentionResult };

export interface AutomaticBackupOptions {
  now?: number;
  signal?: AbortSignal;
  onStart?: () => void;
}

type CloudConnection = NonNullable<ReturnType<typeof readCloudConnection>>;

const sameSchedule = (left: AutoBackupSettings, right: AutoBackupSettings): boolean =>
  left.enabled === right.enabled
  && left.intervalDays === right.intervalDays
  && left.destination === right.destination;

const sameCloudConnection = (left: CloudConnection, right: CloudConnection): boolean =>
  left.provider === right.provider
  && (left.auth ?? 'sas') === (right.auth ?? 'sas')
  && left.containerUrl === right.containerUrl
  && left.account === right.account
  && left.container === right.container
  && left.connectedAt === right.connectedAt;

async function syncRecoveryBeforeBackup(signal?: AbortSignal) {
  throwIfAborted(signal);
  const sync = syncNativeLibrary({ signal });
  if (!signal) return sync;
  let cancel = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(abortError('Automatic backup cancelled'));
  });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await Promise.race([sync, cancelled]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export function automaticBackupSavedMessage(
  where: string,
  missing: number,
  retention?: AutomaticBackupRetentionResult,
): string {
  const warnings: string[] = [];
  if (missing > 0) {
    warnings.push(
      `it is incomplete: ${missing} referenced ${missing === 1 ? 'file was' : 'files were'} missing, so some projects may not fully restore`,
    );
  }
  if (retention && !retention.complete) {
    warnings.push('older automatic device backups could not all be removed, but the new backup was preserved');
  }
  return `Automatic backup saved to ${where}${warnings.length ? `, but ${warnings.join('; ')}` : ''}.`;
}

/**
 * Performs one due schedule run. Validation happens before a potentially large archive is
 * assembled, and the shared activity claim prevents overlap with manual backup/restore work.
 */
export async function runAutomaticBackupIfDue(options: AutomaticBackupOptions = {}): Promise<AutomaticBackupResult> {
  let settings = readAutoBackupSettings();
  if (!settings.enabled) return { kind: 'disabled' };
  const now = options.now ?? Date.now();
  if (!autoBackupDue(settings, readLastScheduledBackup(), now)) return { kind: 'not-due' };

  const releaseActivity = await claimBackupActivity('automatic');
  if (!releaseActivity) return { kind: 'busy' };

  let releaseWakeLock = () => {};
  try {
    throwIfAborted(options.signal);
    settings = readAutoBackupSettings();
    if (!settings.enabled) return { kind: 'disabled' };
    // Another tab may have completed the due run while this tab was claiming the lock.
    if (!autoBackupDue(settings, readLastScheduledBackup(), now)) return { kind: 'not-due' };

    let cloud: CloudConnection | null = null;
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
    throwIfAborted(options.signal);
    // The Android startup recovery merge can add local records after the app first opens.
    // Await the same serialized mirror job so an automatic archive cannot beat that merge.
    const recovery = await syncRecoveryBeforeBackup(options.signal);
    if (recovery.recoveryComplete === false) {
      return {
        kind: 'unavailable',
        message: recovery.warning ?? 'Automatic backup is waiting for Android recovery to finish. Keep Reelly? open and try again.',
      };
    }
    const sink = new BlobSink();
    const summary = await writeBackup(appStore, sink, {
      files: true,
      build: BUILD_ID,
      signal: options.signal,
    });
    const blob = sink.toBlob();
    const startedAt = new Date(now);
    const name = automaticBackupFileName(startedAt);
    let where: string;
    let retention: AutomaticBackupRetentionResult | undefined;
    const latestSettings = readAutoBackupSettings();
    if (!sameSchedule(settings, latestSettings)) {
      throw abortError('Automatic backup settings changed');
    }
    throwIfAborted(options.signal);
    if (cloud) {
      const latestCloud = readCloudConnection();
      if (!latestCloud || !sameCloudConnection(cloud, latestCloud)) {
        throw abortError('Automatic backup connection changed');
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return { kind: 'offline' };
      const cloudPath = automaticBackupCloudPath(startedAt, settings.intervalDays);
      const result = await uploadAzureBlobAt(latestCloud, blob, cloudPath, {
        signal: options.signal,
      });
      where = `${latestCloud.account}/${latestCloud.container}/${result.blobName}`;
    } else {
      const { nativeSave } = await import('../platform/native');
      const saveSettings = readAutoBackupSettings();
      if (!sameSchedule(settings, saveSettings)) {
        throw abortError('Automatic backup settings changed');
      }
      if (!isNativeApp()) {
        return {
          kind: 'unavailable',
          message: 'Automatic backups to this device need the Android app. Connect direct Azure storage, or turn automatic backups off.',
        };
      }
      throwIfAborted(options.signal);
      where = await nativeSave(blob, `Backups/${name}`, { signal: options.signal });
      markScheduledBackedUp();
      retention = await retainNativeAutomaticBackups(name);
      return { kind: 'saved', where, summary, retention };
    }
    markScheduledBackedUp();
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

  let checking = false;
  let checkQueued = false;
  let activeRun: AbortController | null = null;
  let retryAt = 0;
  let unavailableNotice = '';
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const check = async () => {
    if (checking) {
      checkQueued = true;
      return;
    }
    if (stopped || document.visibilityState === 'hidden' || Date.now() < retryAt) return;
    checking = true;
    const runController = new AbortController();
    activeRun = runController;
    try {
      const result = await runAutomaticBackupIfDue({
        signal: runController.signal,
        onStart: () => toast('Automatic backup started. Keep Reelly? open until it finishes.', 'info'),
      });
      if (result.kind === 'saved') {
        unavailableNotice = '';
        toast(
          automaticBackupSavedMessage(result.where, result.summary.missing, result.retention),
          result.summary.missing > 0 || result.retention?.complete === false ? 'error' : 'success',
        );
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
      if (isAbortError(error) || runController.signal.aborted) return;
      console.error('Automatic backup failed', error);
      retryAt = Date.now() + FAILURE_RETRY_MS;
      toast(`Automatic backup failed. ${errorMessage(error)}`, 'error');
    } finally {
      if (activeRun === runController) activeRun = null;
      checking = false;
      if (checkQueued && !stopped) {
        checkQueued = false;
        queueMicrotask(() => void check());
      }
    }
  };

  const resetBackoff = () => {
    retryAt = 0;
    unavailableNotice = '';
  };
  const changedAndAbort = () => {
    activeRun?.abort();
    resetBackoff();
    void check();
  };
  const backupChanged = () => {
    resetBackoff();
    void check();
  };
  const visible = () => {
    if (document.visibilityState !== 'hidden') void check();
  };
  const connectivityRestored = () => void check();
  const stopSettings = subscribeAutoBackupSettings(changedAndAbort);
  const stopBackup = subscribeBackupChanges(backupChanged);
  const stopCloud = subscribeCloudConnection(changedAndAbort);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('online', connectivityRestored);
  timer = setInterval(() => void check(), CHECK_MS);
  void check();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    activeRun?.abort();
    if (timer !== null) clearInterval(timer);
    stopSettings();
    stopBackup();
    stopCloud();
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('online', connectivityRestored);
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}

