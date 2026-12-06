import { BUILD_ID } from './build';
import { appStore } from './backupStore';
import { openBackup, restoreBackup, writeBackup } from './backup';
import { libraryRevision } from './db';
import { isNative, NATIVE_LIBRARY_FILE, nativeFileInfo, nativeReadFile, nativeReplaceFile } from './native';

const MIRRORED_REVISION_KEY = 'rf-library-mirror-revision';
const IMPORTED_SNAPSHOT_KEY = 'rf-library-imported-snapshot';

let syncing: Promise<LibrarySyncResult> | null = null;

export interface LibrarySyncResult {
  /** projects, clips and media added from the shared Documents snapshot */
  restored: number;
  mirrored: boolean;
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The recovery file still works; this only avoids repeating the same work on the next screen mount.
  }
}

const snapshotId = (info: { size: number; mtime: number }) => `${info.size}:${info.mtime}`;

/**
 * Merges a future install from the shared Documents snapshot, then refreshes that snapshot after local changes.
 * The normal package ID and IndexedDB remain the fast path; Documents is a portable recovery layer rather than
 * a second writable database.
 */
async function sync(): Promise<LibrarySyncResult> {
  const empty: LibrarySyncResult = { restored: 0, mirrored: false };
  if (!isNative()) return empty;

  let info = await nativeFileInfo(NATIVE_LIBRARY_FILE);
  let restored = 0;
  if (info && stored(IMPORTED_SNAPSHOT_KEY) !== snapshotId(info)) {
    const blob = await nativeReadFile(NATIVE_LIBRARY_FILE);
    if (blob) {
      const summary = await restoreBackup(await openBackup(blob), appStore);
      restored =
        summary.projects.added +
        summary.projects.updated +
        summary.media.added +
        summary.clips.added +
        summary.folders;
      remember(IMPORTED_SNAPSHOT_KEY, snapshotId(info));
    }
  }

  const [projects, clips] = await Promise.all([appStore.listProjects(), appStore.clipIds()]);
  if (projects.length === 0 && clips.length === 0) return { ...empty, restored };

  const revision = libraryRevision();
  const mirrorKey = revision ?? 'untracked';
  const mirroredRevision = stored(MIRRORED_REVISION_KEY);
  if (info && mirroredRevision === mirrorKey) return { restored, mirrored: false };

  await nativeReplaceFile(NATIVE_LIBRARY_FILE, (sink) => writeBackup(appStore, sink, { files: true, build: BUILD_ID }));
  info = await nativeFileInfo(NATIVE_LIBRARY_FILE);
  remember(MIRRORED_REVISION_KEY, mirrorKey);
  if (info) remember(IMPORTED_SNAPSHOT_KEY, snapshotId(info));
  return { restored, mirrored: true };
}

/** Serializes concurrent Home mounts into one native merge/write operation. */
export function syncNativeLibrary(): Promise<LibrarySyncResult> {
  syncing ??= sync().finally(() => {
    syncing = null;
  });
  return syncing;
}
