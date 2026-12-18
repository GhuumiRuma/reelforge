/**
 * Moves files out of the container: onto the device as a download, or into memory as `File`s so a
 * project can be started from them. Files come one after another so a phone never holds several
 * big ones at once, and a file that has vanished from the container is skipped, not fatal.
 */
import { throwIfAborted } from '../../shared/abort';
import { displayName, mimeFor, saveNames } from './cloudBrowse';
import { CloudStorageError, type CloudFile } from '../storage/cloudStorage';
import { downloadCloudFile, type CloudConnection } from '../authentication/cloudAccess';
import { downloadBlob, isNativeApp, numberedName } from '../../shared/util';

export interface TransferProgress {
  /** 0-based position of the file being fetched */
  index: number;
  count: number;
  /** readable name of the file being fetched */
  name: string;
  /** size from the listing, and how much of this file has arrived */
  size: number;
  received: number;
  /** what Azure reports for this file; 0 when it didn't say */
  total: number;
  /** bytes of the files already finished, and of the whole selection */
  doneBytes: number;
  allBytes: number;
  /** files finished so far */
  finished: number;
}

export interface TransferOptions {
  signal?: AbortSignal;
  onProgress?: (progress: TransferProgress) => void;
  /** Called after each device save, including saves before a later failure or cancellation. */
  onSaved?: (file: CloudFile) => void;
}

export interface DeviceDownload {
  saved: number;
  /** files that were no longer in the container */
  missing: CloudFile[];
  /** where the files went on Android; null in a browser, which decides for itself */
  folder: string | null;
}

export interface FetchedFiles {
  files: File[];
  missing: CloudFile[];
}

/** Android keeps cloud downloads apart from exports. */
const NATIVE_FOLDER = 'Cloud';
const PROGRESS_INTERVAL_MS = 100;
const MAX_RENAMES = 999;

/** How far through the whole selection a transfer is, 0 to 1. */
export function overallFraction(p: TransferProgress): number {
  if (p.allBytes > 0) return Math.min(1, (p.doneBytes + Math.min(p.received, p.size)) / p.allBytes);
  const within = p.total > 0 ? Math.min(1, p.received / p.total) : 0;
  return Math.min(1, (p.index + within) / Math.max(1, p.count));
}

async function fetchEach<T>(
  connection: CloudConnection,
  files: readonly CloudFile[],
  options: TransferOptions,
  keep: (blob: Blob, file: CloudFile, index: number) => Promise<T>,
): Promise<{ kept: T[]; missing: CloudFile[] }> {
  const allBytes = files.reduce((sum, file) => sum + file.size, 0);
  const kept: T[] = [];
  const missing: CloudFile[] = [];
  let doneBytes = 0;
  let lastEmit = 0;
  // A fast link reports every few kilobytes; the screen only needs a few updates a second.
  const emit = (progress: TransferProgress, force: boolean) => {
    const now = Date.now();
    if (!force && now - lastEmit < PROGRESS_INTERVAL_MS) return;
    lastEmit = now;
    options.onProgress?.(progress);
  };

  for (const [index, file] of files.entries()) {
    throwIfAborted(options.signal);
    const base = { index, count: files.length, name: displayName(file.name), size: file.size, doneBytes, allBytes, finished: kept.length };
    emit({ ...base, received: 0, total: file.size }, true);
    try {
      const blob = await downloadCloudFile(connection, file.path, {
        size: file.size,
        contentType: file.contentType,
        signal: options.signal,
        onProgress: ({ received, total }) => emit({ ...base, received, total }, false),
      });
      kept.push(await keep(blob, file, index));
      doneBytes += file.size;
      emit({ ...base, received: file.size, total: file.size, finished: kept.length }, true);
    } catch (e) {
      if (e instanceof CloudStorageError && e.code === 'not-found') missing.push(file);
      else throw e;
    }
  }
  return { kept, missing };
}

/** The first name in Documents/ReelForge/Cloud that doesn't replace an earlier download. */
async function freeNativeName(name: string): Promise<string> {
  const { nativeSavedFileExists } = await import('../../platform/native');
  let candidate = name;
  for (let n = 2; n <= MAX_RENAMES && await nativeSavedFileExists(`${NATIVE_FOLDER}/${candidate}`); n++) {
    candidate = numberedName(name, n);
  }
  return candidate;
}

/** One line for the toast after a download: how many files went where, and any that had left the container. */
export function downloadSummary(result: DeviceDownload): string {
  const noun = (n: number) => (n === 1 ? 'file' : 'files');
  const parts: string[] = [];
  if (result.saved > 0) {
    parts.push(result.folder ? `Saved ${result.saved} ${noun(result.saved)} to ${result.folder}` : `Downloaded ${result.saved} ${noun(result.saved)}`);
  }
  if (result.missing.length > 0) {
    parts.push(`${result.missing.length} ${noun(result.missing.length)} no longer in the container, so refresh the list`);
  }
  return parts.join('. ') || 'Nothing was downloaded';
}

/** Saves the files to the device: Documents/ReelForge/Cloud on Android, the browser's downloads elsewhere. */
export async function downloadToDevice(
  connection: CloudConnection,
  files: readonly CloudFile[],
  options: TransferOptions = {},
): Promise<DeviceDownload> {
  const names = saveNames(files);
  const native = isNativeApp();
  const { kept, missing } = await fetchEach(connection, files, options, async (blob, file, index) => {
    if (native) {
      const { nativeSave } = await import('../../platform/native');
      await nativeSave(blob, `${NATIVE_FOLDER}/${await freeNativeName(names[index])}`, { signal: options.signal });
    } else {
      downloadBlob(blob, names[index]);
    }
    options.onSaved?.(file);
  });
  return { saved: kept.length, missing, folder: native ? `Documents/ReelForge/${NATIVE_FOLDER}` : null };
}

/** Fetches the files into memory as `File`s the editor can import, labelled so it recognises them. */
export async function fetchAsFiles(
  connection: CloudConnection,
  files: readonly CloudFile[],
  options: TransferOptions = {},
): Promise<FetchedFiles> {
  const names = saveNames(files);
  const { kept, missing } = await fetchEach(connection, files, options, async (blob, file, index) =>
    new File([blob], names[index], {
      type: mimeFor(file.name, blob.type || file.contentType),
      lastModified: file.modified ?? Date.now(),
    }),
  );
  return { files: kept, missing };
}
