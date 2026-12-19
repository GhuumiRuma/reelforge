export type BackupActivityOwner = 'manual' | 'automatic';

let owner: BackupActivityOwner | null = null;

/** Reserves the app-wide backup/restore pipeline. The returned release is idempotent. */
export function claimBackupActivity(next: BackupActivityOwner): (() => void) | null {
  if (owner) return null;
  owner = next;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (owner === next) owner = null;
  };
}

/** Current owner, used by schedule checks and actionable conflict messages. */
export const backupActivityOwner = (): BackupActivityOwner | null => owner;

