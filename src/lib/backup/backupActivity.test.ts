import { afterEach, describe, expect, it, vi } from 'vitest';
import { backupActivityOwner, claimBackupActivity } from './backupActivity';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('backup activity ownership', () => {
  it('serializes manual and automatic jobs and releases idempotently', () => {
    const release = claimBackupActivity('manual');
    expect(release).not.toBeNull();
    expect(backupActivityOwner()).toBe('manual');
    expect(claimBackupActivity('automatic')).toBeNull();

    release!();
    release!();
    expect(backupActivityOwner()).toBeNull();
    const automatic = claimBackupActivity('automatic');
    expect(automatic).not.toBeNull();
    automatic!();
    expect(backupActivityOwner()).toBeNull();
  });
});

