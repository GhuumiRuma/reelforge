export type BackupActivityOwner = 'manual' | 'automatic';

const BACKUP_LOCK_NAME = 'reelforge-backup-activity';

let owner: BackupActivityOwner | null = null;

/** Reserves this page's backup/restore pipeline. The returned release is idempotent. */
export function claimBackupActivity(next: BackupActivityOwner): (() => void) | null {
  if (owner) return null;
  owner = next;
  return makeRelease(next);
}

/**
 * Reserves the backup/restore pipeline across same-origin tabs when Web Locks are
 * available, while retaining the page-local guard on older embedded browsers.
 */
export async function claimBackupActivityCoordinated(next: BackupActivityOwner): Promise<(() => void) | null> {
  const releaseLocal = claimBackupActivity(next);
  if (!releaseLocal) return null;

  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return releaseLocal;

  let releaseLock = () => {};
  let acquired = false;
  let released = false;
  const lockReleased = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });

  const release = () => {
    if (released) return;
    released = true;
    releaseLocal();
    if (acquired) releaseLock();
  };

  try {
    return await new Promise<(() => void) | null>((resolve, reject) => {
      void locks.request(BACKUP_LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          releaseLocal();
          resolve(null);
          return;
        }
        acquired = true;
        resolve(release);
        await lockReleased;
      }).catch((error: unknown) => {
        if (acquired) release();
        else releaseLocal();
        reject(error);
      });
    });
  } catch (error) {
    releaseLocal();
    throw error;
  }
}

function makeRelease(next: BackupActivityOwner): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (owner === next) owner = null;
  };
}

/** Current page's owner, used by schedule checks and actionable conflict messages. */
export const backupActivityOwner = (): BackupActivityOwner | null => owner;

