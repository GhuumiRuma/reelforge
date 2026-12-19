export type BackupActivityOwner = 'manual' | 'automatic';

const WEB_LOCK_NAME = 'reelforge-backup-activity';
let owner: BackupActivityOwner | null = null;
let releasingWebLock: Promise<void> | null = null;

interface HeldWebLock {
  release(): void;
  released: Promise<void>;
}

/**
 * Claims the same-origin lock when Web Locks are available. `undefined` means this
 * browser cannot coordinate tabs and the in-page owner is still sufficient.
 */
async function claimWebLock(): Promise<HeldWebLock | null | undefined> {
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function') return undefined;
  return new Promise((resolve) => {
    let settled = false;
    let releaseCompleted = () => {};
    const released = new Promise<void>((resolveReleased) => { releaseCompleted = resolveReleased; });
    const finish = (value: HeldWebLock | null | undefined) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      void navigator.locks.request(
        WEB_LOCK_NAME,
        { mode: 'exclusive', ifAvailable: true },
        async (lock) => {
          if (!lock) {
            finish(null);
            return;
          }
          let releaseHold = () => {};
          const held = new Promise<void>((resolveHeld) => { releaseHold = resolveHeld; });
          finish({ release: () => releaseHold(), released });
          await held;
        },
      ).then(
        () => releaseCompleted(),
        () => {
          releaseCompleted();
          finish(undefined);
        },
      );
    } catch {
      releaseCompleted();
      finish(undefined);
    }
  });
}

/**
 * Reserves the backup/restore pipeline in this page and, where available, across
 * same-origin tabs. The returned release is idempotent.
 */
export async function claimBackupActivity(next: BackupActivityOwner): Promise<(() => void) | null> {
  if (owner) return null;
  owner = next;
  const previousRelease = releasingWebLock;
  if (previousRelease) await previousRelease;
  const webLock = await claimWebLock();
  if (webLock === null) {
    if (owner === next) owner = null;
    return null;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (webLock) {
      releasingWebLock = webLock.released;
      void webLock.released.then(
        () => { if (releasingWebLock === webLock.released) releasingWebLock = null; },
        () => { if (releasingWebLock === webLock.released) releasingWebLock = null; },
      );
      webLock.release();
    }
    if (owner === next) owner = null;
  };
}

/** Current owner, used by schedule checks and actionable conflict messages. */
export const backupActivityOwner = (): BackupActivityOwner | null => owner;

