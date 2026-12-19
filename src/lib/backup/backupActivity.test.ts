import { afterEach, describe, expect, it, vi } from 'vitest';
import { backupActivityOwner, claimBackupActivity } from './backupActivity';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('backup activity ownership', () => {
  it('serializes manual and automatic jobs and releases idempotently', async () => {
    vi.stubGlobal('navigator', {});
    const pending = claimBackupActivity('manual');
    expect(backupActivityOwner()).toBe('manual');
    await expect(claimBackupActivity('automatic')).resolves.toBeNull();
    const release = await pending;
    expect(release).not.toBeNull();
    expect(backupActivityOwner()).toBe('manual');

    release!();
    release!();
    expect(backupActivityOwner()).toBeNull();
    const automatic = await claimBackupActivity('automatic');
    expect(automatic).not.toBeNull();
    automatic!();
    expect(backupActivityOwner()).toBeNull();
  });

  it('holds a same-origin Web Lock until the activity is released', async () => {
    let locked = false;
    const request = vi.fn((_name: string, _options: LockOptions, callback: LockGrantedCallback<unknown>) => {
      locked = true;
      return Promise.resolve(callback({} as Lock)).finally(() => { locked = false; });
    });
    vi.stubGlobal('navigator', { locks: { request } });

    const release = await claimBackupActivity('manual');
    expect(request).toHaveBeenCalledWith(
      'reelforge-backup-activity',
      { mode: 'exclusive', ifAvailable: true },
      expect.any(Function),
    );
    expect(backupActivityOwner()).toBe('manual');
    expect(locked).toBe(true);
    release!();
    const releaseNext = await claimBackupActivity('automatic');
    expect(releaseNext).not.toBeNull();
    expect(locked).toBe(true);
    expect(backupActivityOwner()).toBe('automatic');
    releaseNext!();
    await vi.waitFor(() => expect(locked).toBe(false));
    expect(backupActivityOwner()).toBeNull();
  });

  it('yields when another tab owns the Web Lock', async () => {
    const request = vi.fn(
      (_name: string, _options: LockOptions, callback: LockGrantedCallback<unknown>) => callback(null),
    );
    vi.stubGlobal('navigator', { locks: { request } });

    await expect(claimBackupActivity('automatic')).resolves.toBeNull();
    expect(backupActivityOwner()).toBeNull();
  });

  it('keeps page-local serialization when Web Locks are unavailable or fail', async () => {
    vi.stubGlobal('navigator', { locks: { request: vi.fn(() => { throw new Error('unsupported'); }) } });
    const release = await claimBackupActivity('manual');
    expect(release).not.toBeNull();
    await expect(claimBackupActivity('automatic')).resolves.toBeNull();
    release!();
    expect(backupActivityOwner()).toBeNull();
  });
});

