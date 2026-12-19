import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutoBackupSettings } from './autoBackupSettings';

const harness = vi.hoisted(() => ({
  settings: {
    enabled: true,
    intervalDays: 7,
    destination: 'device',
  } as AutoBackupSettings,
  lastBackupAt: null as number | null,
  native: true,
  connection: null as null | { account: string; container: string },
  writeBackup: vi.fn(),
  upload: vi.fn(),
  save: vi.fn(),
  mark: vi.fn(),
  hold: vi.fn(),
  releaseWake: vi.fn(),
  claim: vi.fn(),
  releaseActivity: vi.fn(),
  sync: vi.fn(),
  flush: vi.fn(),
}));

vi.mock('./autoBackupSettings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./autoBackupSettings')>()),
  readAutoBackupSettings: () => ({ ...harness.settings }),
  subscribeAutoBackupSettings: () => () => {},
}));
vi.mock('./backupReminder', () => ({
  markBackedUp: harness.mark,
  readLastBackup: () => harness.lastBackupAt,
  subscribeBackupChanges: () => () => {},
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
  subscribeCloudConnection: () => () => {},
  uploadAzureBlob: harness.upload,
}));
vi.mock('../platform/device', () => ({ holdWakeLock: harness.hold }));
vi.mock('../platform/native', () => ({ nativeSave: harness.save }));
vi.mock('../library/libraryMirror', () => ({ syncNativeLibrary: harness.sync }));
vi.mock('../shared/util', () => ({ isNativeApp: () => harness.native }));
vi.mock('../../state/editor/store', () => ({ flushSaveChecked: harness.flush, toast: vi.fn() }));
vi.mock('./backupActivity', () => ({ claimBackupActivity: harness.claim }));

const { runAutomaticBackupIfDue } = await import('./autoBackup');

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

beforeEach(() => {
  vi.clearAllMocks();
  harness.settings = { enabled: true, intervalDays: 7, destination: 'device' };
  harness.lastBackupAt = null;
  harness.native = true;
  harness.connection = null;
  harness.writeBackup.mockResolvedValue(summary);
  harness.save.mockResolvedValue('Documents/ReelForge/Backups/ReelForge-backup.rfbackup');
  harness.upload.mockResolvedValue({ blobName: 'backups/ReelForge-backup.rfbackup', size: 6 });
  harness.hold.mockReturnValue(harness.releaseWake);
  harness.claim.mockReturnValue(harness.releaseActivity);
  harness.sync.mockResolvedValue({ restored: 0, mirrored: false, records: 1 });
  harness.flush.mockResolvedValue(undefined);
});

describe('running an automatic backup', () => {
  it('does not create work while disabled or still within its cadence', async () => {
    harness.settings.enabled = false;
    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toEqual({ kind: 'disabled' });

    harness.settings.enabled = true;
    harness.lastBackupAt = NOW - 1_000;
    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toEqual({ kind: 'not-due' });
    expect(harness.claim).not.toHaveBeenCalled();
  });

  it('writes a full backup into the device Backups folder and marks success', async () => {
    const onStart = vi.fn();
    const result = await runAutomaticBackupIfDue({ now: NOW, onStart });

    expect(result).toMatchObject({
      kind: 'saved',
      where: 'Documents/ReelForge/Backups/ReelForge-backup.rfbackup',
      summary,
    });
    expect(harness.claim).toHaveBeenCalledWith('automatic');
    expect(onStart).toHaveBeenCalledOnce();
    expect(harness.flush).toHaveBeenCalledOnce();
    expect(harness.sync).toHaveBeenCalledWith({ signal: undefined });
    expect(harness.writeBackup).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ files: true }));
    expect(harness.save).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^Backups\/ReelForge-backup-.+\.rfbackup$/), expect.objectContaining({ signal: undefined }));
    expect(harness.mark).toHaveBeenCalledOnce();
    expect(harness.releaseWake).toHaveBeenCalledOnce();
    expect(harness.releaseActivity).toHaveBeenCalledOnce();
  });

  it('uploads to connected direct Azure storage instead of a local file', async () => {
    harness.settings.destination = 'cloud';
    harness.connection = { account: 'account', container: 'container' };

    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toMatchObject({
      kind: 'saved',
      where: 'account/container/backups/ReelForge-backup.rfbackup',
    });
    expect(harness.upload).toHaveBeenCalledWith(
      harness.connection,
      expect.any(Blob),
      expect.stringMatching(/^ReelForge-backup-.+\.rfbackup$/),
      expect.objectContaining({ folder: 'backups' }),
    );
    expect(harness.save).not.toHaveBeenCalled();
  });

  it('reports unavailable destinations without assembling an archive', async () => {
    harness.native = false;
    await expect(runAutomaticBackupIfDue({ now: NOW })).resolves.toMatchObject({ kind: 'unavailable' });
    expect(harness.writeBackup).not.toHaveBeenCalled();
    expect(harness.releaseActivity).toHaveBeenCalledOnce();
  });

  it('yields when another backup or restore owns the pipeline', async () => {
    harness.claim.mockReturnValue(null);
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

