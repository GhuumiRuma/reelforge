import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutoBackupSettings } from './autoBackupSettings';
import { automaticBackupCloudPath } from './autoBackupRetention';

interface TestConnection {
  provider: 'azure-blob';
  auth: 'sas';
  containerUrl: string;
  account: string;
  container: string;
  connectedAt: number;
  expiresAt: number;
  remembered: boolean;
}

const harness = vi.hoisted(() => ({
  settings: {
    enabled: true,
    intervalDays: 7,
    destination: 'device',
  } as AutoBackupSettings,
  lastBackupAt: null as number | null,
  scheduledBackupAt: null as number | null,
  native: true,
  connection: null as null | TestConnection,
  settingsListener: null as null | (() => void),
  backupListener: null as null | (() => void),
  cloudListener: null as null | (() => void),
  writeBackup: vi.fn(),
  upload: vi.fn(),
  save: vi.fn(),
  retain: vi.fn(),
  mark: vi.fn(),
  hold: vi.fn(),
  releaseWake: vi.fn(),
  claim: vi.fn(),
  releaseActivity: vi.fn(),
  sync: vi.fn(),
  flush: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('./autoBackupSettings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./autoBackupSettings')>()),
  readAutoBackupSettings: () => ({ ...harness.settings }),
  subscribeAutoBackupSettings: (listener: () => void) => {
    harness.settingsListener = listener;
    return () => {};
  },
}));
vi.mock('./backupReminder', () => ({
  markScheduledBackedUp: harness.mark,
  readLastBackup: () => harness.lastBackupAt,
  readLastScheduledBackup: () => harness.scheduledBackupAt,
  subscribeBackupChanges: (listener: () => void) => {
    harness.backupListener = listener;
    return () => {};
  },
}));
vi.mock('./backupStore', () => ({ appStore: {} }));
vi.mock('./backup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./backup')>()),
  BlobSink: class {
    toBlob() { return new Blob(['backup']); }
  },
  writeBackup: harness.writeBackup,
}));
vi.mock('../cloud/storage/cloudStorage', () => ({
  readCloudConnection: () => harness.connection,
  subscribeCloudConnection: (listener: () => void) => {
    harness.cloudListener = listener;
    return () => {};
  },
  uploadAzureBlobAt: harness.upload,
}));
vi.mock('../platform/device', () => ({ holdWakeLock: harness.hold }));
vi.mock('../platform/native', () => ({ nativeSave: harness.save }));
vi.mock('../library/libraryMirror', () => ({ syncNativeLibrary: harness.sync }));
vi.mock('../shared/util', () => ({ isNativeApp: () => harness.native }));
vi.mock('../../state/editor/store', () => ({ flushSaveChecked: harness.flush, toast: harness.toast }));
vi.mock('./backupActivity', () => ({ claimBackupActivity: harness.claim }));
vi.mock('./autoBackupRetention', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./autoBackupRetention')>()),
  retainNativeAutomaticBackups: harness.retain,
}));

const {
  automaticBackupSavedMessage,
  runAutomaticBackupIfDue,
  startAutomaticBackupScheduler,
} = await import('./autoBackup');

const summary = {
  projects: 1,
  folders: 0,
  media: 2,
  clips: 3,
  extras: [],
  missing: 0,
  bytes: 6,
  files: true,
};
const NOW = Date.parse('2026-12-18T23:00:00Z');
const connection = (label: string, connectedAt = NOW): TestConnection => ({
  provider: 'azure-blob',
  auth: 'sas',
  containerUrl: `https://${label}.blob.core.windows.net/container?sig=test`,
  account: label,
  container: 'container',
  connectedAt,
  expiresAt: NOW + 86_400_000,
  remembered: false,
});

let stopScheduler: (() => void) | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  harness.settings = { enabled: true, intervalDays: 7, destination: 'device' };
  harness.lastBackupAt = null;
  harness.scheduledBackupAt = null;
  harness.native = true;
  harness.connection = null;
  harness.settingsListener = null;
  harness.backupListener = null;
  harness.cloudListener = null;
  harness.writeBackup.mockResolvedValue(summary);
  harness.save.mockImplementation(async (_blob: Blob, name: string) => `Documents/ReelForge/${name}`);
  harness.upload.mockImplementation(async (_connection: unknown, _blob: Blob, name: string) => ({ blobName: name, size: 6 }));
  harness.hold.mockReturnValue(harness.releaseWake);
  harness.claim.mockResolvedValue(harness.releaseActivity);
  harness.sync.mockResolvedValue({ restored: 0, mirrored: false, records: 1, recoveryComplete: true });
  harness.flush.mockResolvedValue(undefined);
  harness.retain.mockResolvedValue({
    destination: 'device',
    protectedPath: 'ReelForge/Backups/ReelForge-automatic-backup-2026-12-18-2300.rfbackup',
    complete: true,
    keptPaths: [],
    deletedPaths: [],
    issues: [],
  });
});

afterEach(() => {
  stopScheduler?.();
  stopScheduler = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

function fakeBrowser() {
  const documentListeners = new Map<string, () => void>();
  const windowListeners = new Map<string, () => void>();
  const documentState = {
    visibilityState: 'visible',
    addEventListener: (name: string, listener: () => void) => documentListeners.set(name, listener),
    removeEventListener: (name: string) => documentListeners.delete(name),
  };
  const windowState = {
    addEventListener: (name: string, listener: () => void) => windowListeners.set(name, listener),
    removeEventListener: (name: string) => windowListeners.delete(name),
  };
  vi.stubGlobal('document', documentState);
  vi.stubGlobal('window', windowState);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('setInterval', vi.fn(() => 1));
  vi.stubGlobal('clearInterval', vi.fn());
  return {
    visible: () => documentListeners.get('visibilitychange')?.(),
    online: () => windowListeners.get('online')?.(),
  };
}

describe('running an automatic backup', () => {
  it('does not create work while disabled or still within its cadence', async () => {
    harness.settings.enabled = false;
    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toEqual({ kind: 'disabled' });

    harness.settings.enabled = true;
    harness.scheduledBackupAt = NOW - 1_000;
    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toEqual({ kind: 'not-due' });
    expect(harness.claim).not.toHaveBeenCalled();
  });

  it('does not let a recent manual backup postpone the scheduled full backup', async () => {
    harness.lastBackupAt = NOW;
    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toMatchObject({ kind: 'saved' });
    expect(harness.writeBackup).toHaveBeenCalledOnce();
  });

  it('writes a full backup into the device Backups folder and marks both timestamps', async () => {
    const onStart = vi.fn();
    const result = await runAutomaticBackupIfDue({ now: NOW, onStart });

    expect(result).toMatchObject({
      kind: 'saved',
      where: expect.stringMatching(/^Documents\/ReelForge\/Backups\/ReelForge-automatic-backup-.+\.rfbackup$/),
      summary,
    });
    expect(harness.claim).toHaveBeenCalledWith('automatic');
    expect(onStart).toHaveBeenCalledOnce();
    expect(harness.flush).toHaveBeenCalledOnce();
    expect(harness.sync).toHaveBeenCalledWith({ signal: undefined });
    expect(harness.writeBackup).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ files: true }));
    expect(harness.save).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^Backups\/ReelForge-automatic-backup-.+\.rfbackup$/), expect.objectContaining({ signal: undefined }));
    expect(harness.retain).toHaveBeenCalledWith(expect.stringMatching(/^ReelForge-automatic-backup-.+\.rfbackup$/));
    expect(harness.mark).toHaveBeenCalledOnce();
    expect(harness.releaseWake).toHaveBeenCalledOnce();
    expect(harness.releaseActivity).toHaveBeenCalledOnce();
  });

  it('rechecks the scheduled timestamp after acquiring the activity lock', async () => {
    harness.claim.mockImplementationOnce(async () => {
      harness.scheduledBackupAt = NOW;
      return harness.releaseActivity;
    });

    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toEqual({ kind: 'not-due' });
    expect(harness.writeBackup).not.toHaveBeenCalled();
    expect(harness.releaseActivity).toHaveBeenCalledOnce();
  });

  it('uploads to connected direct Azure storage instead of a local file', async () => {
    harness.settings.destination = 'cloud';
    harness.connection = connection('account');

    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toMatchObject({
      kind: 'saved',
      where: `account/container/${automaticBackupCloudPath(new Date(NOW), 7)}`,
    });
    expect(harness.upload).toHaveBeenCalledWith(
      harness.connection,
      expect.any(Blob),
      expect.stringMatching(/^reelforge\/backups\/automatic\/slot-[0-2]\.rfbackup$/),
      expect.objectContaining({ signal: undefined }),
    );
    expect(harness.save).not.toHaveBeenCalled();
    expect(harness.retain).not.toHaveBeenCalled();
  });

  it('revalidates the Azure destination immediately before upload', async () => {
    harness.settings.destination = 'cloud';
    harness.connection = connection('old');
    harness.writeBackup.mockImplementationOnce(async () => {
      harness.connection = connection('replacement', NOW + 1);
      return summary;
    });

    await expect(runAutomaticBackupIfDue({ now: NOW })).rejects.toMatchObject({ name: 'AbortError' });
    expect(harness.upload).not.toHaveBeenCalled();
    expect(harness.mark).not.toHaveBeenCalled();
  });

  it('revalidates changed settings before saving to the device', async () => {
    harness.writeBackup.mockImplementationOnce(async () => {
      harness.settings.destination = 'cloud';
      harness.connection = connection('replacement');
      return summary;
    });

    await expect(runAutomaticBackupIfDue({ now: NOW })).rejects.toMatchObject({ name: 'AbortError' });
    expect(harness.save).not.toHaveBeenCalled();
    expect(harness.mark).not.toHaveBeenCalled();
  });

  it('reports unavailable destinations without assembling an archive', async () => {
    harness.native = false;
    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toMatchObject({ kind: 'unavailable' });
    expect(harness.writeBackup).not.toHaveBeenCalled();
    expect(harness.releaseActivity).toHaveBeenCalledOnce();
  });

  it('does not create an archive when recovery is incomplete', async () => {
    harness.sync.mockResolvedValueOnce({
      restored: 1,
      mirrored: false,
      records: 2,
      recoveryComplete: false,
      skipped: 1,
      warning: 'One recovery item could not be restored.',
    });

    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toEqual({
      kind: 'unavailable',
      message: 'One recovery item could not be restored.',
    });
    expect(harness.writeBackup).not.toHaveBeenCalled();
  });

  it('yields when another backup or restore owns the pipeline', async () => {
    harness.claim.mockResolvedValue(null);
    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toEqual({ kind: 'busy' });
    expect(harness.writeBackup).not.toHaveBeenCalled();
  });

  it('releases its activity and wake lock when the editor cannot flush', async () => {
    harness.flush.mockRejectedValue(new Error('storage full'));

    await expect(runAutomaticBackupIfDue({ now: NOW })).rejects.toThrow('storage full');
    expect(harness.writeBackup).not.toHaveBeenCalled();
    expect(harness.releaseWake).toHaveBeenCalledOnce();
    expect(harness.releaseActivity).toHaveBeenCalledOnce();
  });
});

describe('automatic backup feedback and scheduling', () => {
  it('describes missing files as an incomplete backup warning', () => {
    expect(automaticBackupSavedMessage('Azure/example', 2)).toMatch(/incomplete/i);
    expect(automaticBackupSavedMessage('Azure/example', 2)).toContain('2 referenced files');
    expect(automaticBackupSavedMessage('Azure/example', 1)).toContain('1 referenced file was missing');
  });

  it('describes cleanup failures without hiding the saved archive', () => {
    const retention = {
      destination: 'device' as const,
      protectedPath: 'ReelForge/Backups/new.rfbackup',
      complete: false,
      keptPaths: [],
      deletedPaths: [],
      issues: [],
    };
    expect(automaticBackupSavedMessage('Documents/ReelForge/Backups/new.rfbackup', 0, retention))
      .toMatch(/older automatic device backups could not all be removed/i);
  });

  it('shows an error toast instead of success when the archive omitted files', async () => {
    fakeBrowser();
    harness.writeBackup.mockResolvedValue({ ...summary, missing: 2 });
    stopScheduler = startAutomaticBackupScheduler();
    await settle();

    expect(harness.toast).toHaveBeenCalledWith(expect.stringMatching(/incomplete.*2 referenced files/i), 'error');
    expect(harness.toast).not.toHaveBeenCalledWith(expect.any(String), 'success');
  });

  it('does not clear failure backoff for visibility or online events', async () => {
    const browser = fakeBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    harness.writeBackup.mockRejectedValue(new Error('disk unavailable'));
    stopScheduler = startAutomaticBackupScheduler();
    await settle();
    expect(harness.writeBackup).toHaveBeenCalledOnce();

    browser.visible();
    browser.online();
    await settle();
    expect(harness.writeBackup).toHaveBeenCalledOnce();

    harness.writeBackup.mockResolvedValue(summary);
    harness.backupListener?.();
    await settle();
    expect(harness.writeBackup).toHaveBeenCalledTimes(2);
  });

  it('aborts a changed destination and later checks with the new settings', async () => {
    fakeBrowser();
    let activeSignal: AbortSignal | undefined;
    harness.writeBackup
      .mockImplementationOnce((_store, _sink, options: { signal?: AbortSignal }) => {
        activeSignal = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')));
        });
      })
      .mockResolvedValue(summary);
    stopScheduler = startAutomaticBackupScheduler();
    await settle();

    harness.settings = { ...harness.settings, destination: 'cloud' };
    harness.connection = connection('new-destination');
    harness.settingsListener?.();
    await settle();

    expect(activeSignal?.aborted).toBe(true);
    expect(harness.writeBackup).toHaveBeenCalledTimes(2);
    expect(harness.upload).toHaveBeenCalledOnce();
    expect(harness.save).not.toHaveBeenCalled();
  });

  it('aborts while a shared recovery sync is still pending', async () => {
    fakeBrowser();
    harness.sync
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue({ restored: 0, mirrored: false, records: 1, recoveryComplete: true });
    stopScheduler = startAutomaticBackupScheduler();
    await settle();

    harness.settingsListener?.();
    await settle();

    expect(harness.releaseActivity).toHaveBeenCalledTimes(2);
    expect(harness.sync).toHaveBeenCalledTimes(2);
    expect(harness.writeBackup).toHaveBeenCalledOnce();
  });

  it('aborts a disconnected Azure run and lets a later check use the replacement', async () => {
    fakeBrowser();
    harness.settings.destination = 'cloud';
    harness.connection = connection('old');
    let activeSignal: AbortSignal | undefined;
    harness.writeBackup
      .mockImplementationOnce((_store, _sink, options: { signal?: AbortSignal }) => {
        activeSignal = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')));
        });
      })
      .mockResolvedValue(summary);
    stopScheduler = startAutomaticBackupScheduler();
    await settle();

    harness.connection = connection('new', NOW + 1);
    harness.cloudListener?.();
    await settle();

    expect(activeSignal?.aborted).toBe(true);
    expect(harness.writeBackup).toHaveBeenCalledTimes(2);
    expect(harness.upload).toHaveBeenCalledWith(
      harness.connection,
      expect.any(Blob),
      expect.any(String),
      expect.any(Object),
    );
  });
});
