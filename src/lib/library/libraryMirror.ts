import { isAbortError, throwIfAborted } from '../shared/abort';
import { BUILD_ID } from '../build';
import { appStore } from '../backup/backupStore';
import {
  isAsset,
  isClipMeta,
  isFolder,
  isProject,
  normalizeProjectMakeup,
  SETTING_KEYS,
  type BlobRef,
} from '../backup/backup';
import { portableSetting } from '../cloud/authentication/connectionSettings';
import {
  currentLibraryActor,
  libraryRevision,
  listLocalLibraryRecords,
  mergeLocalLibraryRecord,
} from '../db';
import { errorMessage } from '../shared/errors';
import {
  LIBRARY_CHANGED_EVENT,
  LIBRARY_CHUNK_BYTES,
  LIBRARY_MANIFEST_MAX_BYTES,
  compareLibraryVersions,
  createLibraryManifest,
  legacyLibraryVersion,
  libraryRecordKey,
  parseLibraryManifest,
  sha256Hex,
  type LibraryBlobRef,
  type LibrarySnapshotManifest,
  type LibrarySnapshotRecord,
  type LocalLibraryRecord,
} from './librarySnapshot';
import {
  isNative,
  NATIVE_LIBRARY_ALIAS_HEADS,
  NATIVE_LIBRARY_ALIAS_MANIFEST,
  NATIVE_LIBRARY_ALIAS_PACKAGE,
  NATIVE_LIBRARY_CHUNKS,
  NATIVE_LIBRARY_LEGACY_DIRECTORY,
  NATIVE_LIBRARY_HEADS,
  NATIVE_LIBRARY_LEGACY_FILE,
  NATIVE_LIBRARY_LEGACY_HEADS,
  NATIVE_LIBRARY_LEGACY_MANIFEST,
  NATIVE_LIBRARY_MANIFEST,
  nativeDirectory,
  nativeFileInfo,
  nativeDocumentsPermission,
  nativeLibraryFreeBytes,
  nativeMove,
  nativeReadRange,
  nativeReadText,
  nativeRemoveFile,
  nativeReplaceText,
  nativeWriteFile,
} from '../platform/native';

const MIRRORED_REVISION_KEY = 'rf-library-mirror-revision-v2';
const IMPORTED_SNAPSHOT_KEY = 'rf-library-imported-snapshot-v2';
const LEGACY_INDEX_MAX_BYTES = 64 * 1024 * 1024;
const LEGACY_HEAD = 12;
const LEGACY_TAIL = 12;
const LEGACY_MAGIC = new TextEncoder().encode('RFBACKUP');
const MAX_HEADS = 256;
const CLEANUP_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MIRROR_FREE_SPACE_RESERVE_BYTES = 64 * 1024 * 1024;

export const LIBRARY_SYNC_ERROR_EVENT = 'reelforge:library-sync-error';
export const LIBRARY_SYNC_PROGRESS_EVENT = 'reelforge:library-sync-progress';

export interface LibrarySyncProgress {
  phase: 'read' | 'restore' | 'write';
  progress: number;
  label: string;
}

export interface LibrarySyncOptions {
  signal?: AbortSignal;
  onProgress?: (progress: LibrarySyncProgress) => void;
}

export interface LibrarySyncResult {
  restored: number;
  mirrored: boolean;
  records: number;
  /**
   * Whether every discovered recovery input was read and all recoverable records were merged.
   * Mirror publication is tracked separately by `mirrored`. This is true for non-native runs,
   * where no native recovery merge is needed.
   */
  recoveryComplete?: boolean;
  permissionRequired?: boolean;
  /** Records that could not be restored this time; the recovery copy is left untouched so a later sync retries them. */
  skipped?: number;
  /** Why recovery or mirror publication did not fully complete. */
  warning?: string;
}

let syncing: Promise<LibrarySyncResult> | null = null;
let mirrorStarted = false;
let mirrorTimer: ReturnType<typeof setTimeout> | undefined;
let mirrorSyncing = false;
let mirrorRequested = false;
const verifiedChunks = new Map<string, string>();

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
    // The recovery files still work; this marker only avoids repeating an identical merge.
  }
}

function progress(options: LibrarySyncOptions, phase: LibrarySyncProgress['phase'], value: number, label: string): void {
  options.onProgress?.({ phase, progress: Math.min(1, Math.max(0, value)), label });
}

const errorText = errorMessage;
const RETRY_DELAYS_MS = [150, 600];

/** Retries a flaky Documents read (Android can briefly refuse to open a file another process is scanning). */
async function retried<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (isAbortError(error) || attempt >= RETRY_DELAYS_MS.length) throw error;
      throwIfAborted(signal);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}

/** Keeps a message readable in a toast by shortening the long storage paths Android puts in errors. */
const friendlyError = (error: unknown): string =>
  isDocumentsPermissionError(error)
    ? 'Documents access is denied. On Android 11 or later, files from a previous installation may be inaccessible. Restore an exported backup instead.'
    : errorText(error).replace(/(?:file:\/\/)?\/storage\/[^\s'",]+\/(Documents\/ReelForge\/[^\s'",]*)/g, '$1').replace(/Documents\/ReelForge\/Library\/[^\s'",]*\//g, 'Documents/ReelForge/…/');

function isDocumentsPermissionError(error: unknown): boolean {
  const text = errorText(error);
  return /\bEACCES\b|permission denied|not allowed to access|external storage/i.test(text);
}

function preferredRecoveryFailure(...failures: unknown[]): unknown {
  for (const failure of failures) if (isDocumentsPermissionError(failure)) return failure;
  return failures.find((failure) => failure !== undefined && failure !== null);
}

const recordKey = (record: LocalLibraryRecord | LibrarySnapshotRecord) => libraryRecordKey(record.kind, record.id);
const kindOrder: Record<LibrarySnapshotRecord['kind'], number> = { folder: 0, media: 1, clip: 2, project: 3 };

function sortedRecords(records: LibrarySnapshotRecord[]): LibrarySnapshotRecord[] {
  return records.sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || a.id.localeCompare(b.id));
}

function mergeSnapshotRecords(manifests: LibrarySnapshotManifest[]): { records: LibrarySnapshotRecord[]; settings: Record<string, string>; token: string } {
  const records = new Map<string, LibrarySnapshotRecord>();
  const settings: Record<string, string> = {};
  const tokens: string[] = [];
  for (const manifest of [...manifests].sort((a, b) => a.writer.localeCompare(b.writer))) {
    tokens.push(`${manifest.writer}:${manifest.recordsHash}`);
    for (const [key, value] of Object.entries(manifest.settings)) if (!(key in settings)) settings[key] = value;
    for (const record of manifest.records) {
      const current = records.get(recordKey(record));
      if (!current || compareLibraryVersions(record.version, current.version) > 0) records.set(recordKey(record), record);
    }
  }
  return { records: sortedRecords([...records.values()]), settings, token: tokens.join('|') };
}

async function readManifestGroup(
  manifestPath: string,
  headsPath: string,
  options: LibrarySyncOptions,
): Promise<{ records: LibrarySnapshotRecord[]; settings: Record<string, string>; token: string; complete: boolean; failure?: unknown } | null> {
  const paths = [manifestPath];
  const heads = (await nativeDirectory(headsPath))
    .filter((entry) => entry.type === 'file' && entry.name.endsWith('.json'))
    .map((entry) => `${headsPath}/${entry.name}`)
    .sort();
  if (heads.length > MAX_HEADS) throw new Error('Too many recovery heads are present for this Reelly? installation.');
  paths.push(...heads);

  const manifests: LibrarySnapshotManifest[] = [];
  const seen = new Set<string>();
  let failure: unknown = null;
  for (let index = 0; index < paths.length; index++) {
    throwIfAborted(options.signal);
    const path = paths[index]!;
    try {
      const text = await retried(() => nativeReadText(path, LIBRARY_MANIFEST_MAX_BYTES), options.signal);
      if (text === null) {
        if (index > 0) failure ??= new Error(`An enumerated recovery head could not be read: ${path}`);
        continue;
      }
      const manifest = await parseLibraryManifest(text);
      const duplicate = `${manifest.writer}:${manifest.recordsHash}`;
      if (!seen.has(duplicate)) {
        seen.add(duplicate);
        manifests.push(manifest);
      }
    } catch (error) {
      if (isAbortError(error)) throw error;
      // One unreadable or damaged head must not hide the others; they are merged by record version.
      console.warn(`Skipping an unreadable recovery manifest: ${path}`, error);
      if (failure === null || isDocumentsPermissionError(error)) failure = error;
    }
    progress(options, 'read', (index + 1) / paths.length, 'Reading the recovery directory…');
  }
  if (!manifests.length && !failure) return null;
  return {
    ...(manifests.length ? mergeSnapshotRecords(manifests) : { records: [], settings: {}, token: '' }),
    complete: failure === null,
    ...(failure ? { failure } : {}),
  };
}

interface RecoveryRead {
  records: LibrarySnapshotRecord[];
  settings: Record<string, string>;
  token: string;
  complete: boolean;
  failure?: unknown;
  aliasWarning?: unknown;
}

function withAlias(primary: RecoveryRead, alias: RecoveryRead): RecoveryRead {
  const records = new Map(primary.records.map((record) => [recordKey(record), record]));
  for (const record of alias.records) if (!records.has(recordKey(record))) records.set(recordKey(record), record);
  const failure = preferredRecoveryFailure(primary.failure, !alias.complete ? alias.failure : undefined);
  return {
    records: sortedRecords([...records.values()]),
    settings: { ...alias.settings, ...primary.settings },
    token: [primary.token, alias.token].filter(Boolean).join('|'),
    complete: primary.complete && alias.complete,
    ...(failure ? { failure } : {}),
    ...(!alias.complete && alias.failure ? { aliasWarning: alias.failure } : {}),
  };
}

async function readRecoveryManifests(options: LibrarySyncOptions): Promise<RecoveryRead | null> {
  const current = await readManifestGroup(NATIVE_LIBRARY_MANIFEST, NATIVE_LIBRARY_HEADS, options);
  let alias: RecoveryRead | null = null;
  let aliasWarning: unknown;
  try {
    const root = await nativeDirectory(NATIVE_LIBRARY_LEGACY_DIRECTORY);
    if (root.some((entry) => entry.name === NATIVE_LIBRARY_ALIAS_PACKAGE && entry.type === 'directory')) {
      alias = await readManifestGroup(NATIVE_LIBRARY_ALIAS_MANIFEST, NATIVE_LIBRARY_ALIAS_HEADS, options);
    }
  } catch (error) {
    if (isAbortError(error)) throw error;
    aliasWarning = error;
  }
  if (current && (current.complete || current.records.length > 0)) {
    if (alias) return withAlias(current, alias);
    return aliasWarning
      ? { ...current, complete: false, failure: aliasWarning, aliasWarning }
      : current;
  }
  if (alias?.complete || alias?.records.length) return current ? withAlias(current, alias) : alias;
  const legacy = await readManifestGroup(NATIVE_LIBRARY_LEGACY_MANIFEST, NATIVE_LIBRARY_LEGACY_HEADS, options);
  if (!current) {
    if (legacy) {
      const failure = preferredRecoveryFailure(alias?.failure, aliasWarning, legacy.failure);
      return alias || aliasWarning
        ? { ...legacy, complete: false, failure }
        : legacy;
    }
    return alias ?? (aliasWarning
      ? { records: [], settings: {}, token: '', complete: false, failure: aliasWarning }
      : null);
  }
  if (!legacy) {
    if (alias) return { ...current, complete: false, failure: preferredRecoveryFailure(current.failure, alias.failure) };
    return aliasWarning ? { ...current, complete: false, failure: preferredRecoveryFailure(current.failure, aliasWarning) } : current;
  }
  const failure = preferredRecoveryFailure(alias?.failure, aliasWarning, current.failure, legacy.failure);
  return {
    ...legacy,
    complete: false,
    failure,
  };
}

async function readBlobReference(ref: LibraryBlobRef, options: LibrarySyncOptions): Promise<{ blob: Blob; cleanup(): Promise<void> }> {
  const total = ref.size;
  let copied = 0;
  const storage = navigator.storage as (StorageManager & { getDirectory?: () => Promise<FileSystemDirectoryHandle> }) | undefined;
  let directory: FileSystemDirectoryHandle | null = null;
  let name = '';
  let writable: FileSystemWritableFileStream | null = null;
  const chunks: Uint8Array<ArrayBuffer>[] = [];

  if (storage?.getDirectory) {
    try {
      const root = await storage.getDirectory();
      directory = await root.getDirectoryHandle('reelforge-recovery', { create: true });
      name = `${Date.now().toString(36)}-${crypto.randomUUID()}.bin`;
      const file = await directory.getFileHandle(name, { create: true });
      writable = await file.createWritable();
    } catch {
      directory = null;
      name = '';
      writable = null;
    }
  }

  try {
    for (const chunk of ref.chunks) {
      throwIfAborted(options.signal);
      const bytes = await retried(() => nativeReadRange(chunk.path, 0, chunk.size), options.signal);
      if (bytes.byteLength !== chunk.size || (await sha256Hex(bytes)) !== chunk.sha256) {
        throw new Error(`The recovery chunk ${chunk.path} failed its integrity check.`);
      }
      if (writable) await writable.write(bytes);
      else chunks.push(bytes);
      copied += bytes.byteLength;
      progress(options, 'restore', copied / Math.max(1, total), 'Restoring recovery data…');
    }
    if (writable) {
      await writable.close();
      writable = null;
      const handle = await directory!.getFileHandle(name);
      const blob = new Blob([await handle.getFile()], { type: ref.type });
      return {
        blob,
        cleanup: async () => {
          await directory?.removeEntry(name).catch(() => undefined);
        },
      };
    }
    return { blob: new Blob(chunks, { type: ref.type }), cleanup: async () => undefined };
  } catch (error) {
    await writable?.abort().catch(() => undefined);
    if (directory && name) await directory.removeEntry(name).catch(() => undefined);
    throw error;
  }
}

async function mergeSnapshotRecord(record: LibrarySnapshotRecord, options: LibrarySyncOptions): Promise<boolean> {
  const cleanups: (() => Promise<void>)[] = [];
  try {
    let local: LocalLibraryRecord;
    if (record.deleted || record.kind === 'project' || record.kind === 'folder') {
      local = record;
    } else if (record.kind === 'media') {
      const prepared = await readBlobReference(record.file, options);
      cleanups.push(prepared.cleanup);
      local = { kind: 'media', id: record.id, version: record.version, deleted: false, value: record.value, blob: prepared.blob };
    } else {
      const file = await readBlobReference(record.file, options);
      cleanups.push(file.cleanup);
      const poster = record.poster ? await readBlobReference(record.poster, options) : null;
      if (poster) cleanups.push(poster.cleanup);
      local = {
        kind: 'clip',
        id: record.id,
        version: record.version,
        deleted: false,
        value: record.value,
        blob: file.blob,
        poster: poster?.blob ?? null,
      };
    }
    const result = await mergeLocalLibraryRecord(local, { onlyIfAbsent: true });
    return result === 'added' || result === 'updated';
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup();
  }
}

function rememberVerifiedChunk(path: string, expectedHash: string, info: { size: number; mtime: number }): void {
  verifiedChunks.set(path, `${expectedHash}:${info.size}:${info.mtime}`);
}

async function verifyExistingChunk(path: string, size: number, expectedHash: string): Promise<boolean> {
  const info = await nativeFileInfo(path);
  if (!info || info.size !== size || size > LIBRARY_CHUNK_BYTES) {
    verifiedChunks.delete(path);
    return false;
  }
  const identity = `${expectedHash}:${info.size}:${info.mtime}`;
  if (verifiedChunks.get(path) === identity) return true;
  const valid = (await sha256Hex(await nativeReadRange(path, 0, size))) === expectedHash;
  if (valid) rememberVerifiedChunk(path, expectedHash, info);
  else verifiedChunks.delete(path);
  return valid;
}

async function ensureChunk(bytes: Uint8Array<ArrayBuffer>, digest = ''): Promise<string> {
  digest ||= await sha256Hex(bytes);
  const path = `${NATIVE_LIBRARY_CHUNKS}/${digest}.bin`;
  if (await verifyExistingChunk(path, bytes.byteLength, digest)) return path;
  verifiedChunks.delete(path);
  const temporary = `${NATIVE_LIBRARY_CHUNKS}/.${digest}-${crypto.randomUUID()}.writing`;
  try {
    await nativeWriteFile(new Blob([bytes]), temporary);
    await nativeRemoveFile(path);
    await nativeMove(temporary, path);
    const info = await nativeFileInfo(path);
    if (info?.size === bytes.byteLength) rememberVerifiedChunk(path, digest, info);
    else verifiedChunks.delete(path);
    return path;
  } catch (error) {
    if (await verifyExistingChunk(path, bytes.byteLength, digest)) return path;
    throw error;
  } finally {
    await nativeRemoveFile(temporary).catch(() => undefined);
  }
}

interface PendingChunk {
  path: string;
  sha256: string;
  size: number;
  blob: Blob;
  offset: number;
}

async function planBlobReference(
  blob: Blob,
  options: LibrarySyncOptions,
  pending: Map<string, PendingChunk>,
): Promise<LibraryBlobRef> {
  const chunks: LibraryBlobRef['chunks'] = [];
  for (let offset = 0; offset < blob.size; offset += LIBRARY_CHUNK_BYTES) {
    throwIfAborted(options.signal);
    const end = Math.min(blob.size, offset + LIBRARY_CHUNK_BYTES);
    const bytes = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    const sha256 = await sha256Hex(bytes);
    const path = `${NATIVE_LIBRARY_CHUNKS}/${sha256}.bin`;
    chunks.push({ path, size: bytes.byteLength, sha256 });
    if (!(await verifyExistingChunk(path, bytes.byteLength, sha256)) && !pending.has(path)) {
      pending.set(path, { path, sha256, size: bytes.byteLength, blob, offset });
    }
  }
  return { size: blob.size, type: blob.type, chunks };
}

async function blobReferenceIsUsable(ref: LibraryBlobRef, blob: Blob): Promise<boolean> {
  if (ref.size !== blob.size || ref.type !== blob.type) return false;
  for (const chunk of ref.chunks) {
    if (!chunk.path.startsWith(`${NATIVE_LIBRARY_CHUNKS}/`) || !(await verifyExistingChunk(chunk.path, chunk.size, chunk.sha256))) return false;
  }
  return true;
}

async function snapshotRecord(
  record: LocalLibraryRecord,
  previous: LibrarySnapshotRecord | undefined,
  options: LibrarySyncOptions,
  pending: Map<string, PendingChunk>,
): Promise<LibrarySnapshotRecord> {
  if (record.deleted || record.kind === 'project' || record.kind === 'folder') return record;
  const sameVersion =
    previous &&
    !previous.deleted &&
    previous.kind === record.kind &&
    compareLibraryVersions(previous.version, record.version) === 0;
  const priorMedia = sameVersion && previous?.kind === 'media' ? previous : null;
  const priorClip = sameVersion && previous?.kind === 'clip' ? previous : null;
  if (record.kind === 'media') {
    if (priorMedia && (await blobReferenceIsUsable(priorMedia.file, record.blob))) {
      return { kind: record.kind, id: record.id, version: record.version, deleted: false, value: record.value, file: priorMedia.file };
    }
    return {
      kind: record.kind,
      id: record.id,
      version: record.version,
      deleted: false,
      value: record.value,
      file: await planBlobReference(record.blob, options, pending),
    };
  }
  const reusePoster =
    priorClip &&
    (record.poster === null
      ? priorClip.poster === null
      : priorClip.poster !== null && (await blobReferenceIsUsable(priorClip.poster, record.poster)));
  const reuseFile = priorClip && (await blobReferenceIsUsable(priorClip.file, record.blob));
  return {
    kind: 'clip',
    id: record.id,
    version: record.version,
    deleted: false,
    value: record.value,
    file: reuseFile ? priorClip.file : await planBlobReference(record.blob, options, pending),
    poster:
      record.poster === null
        ? null
        : reusePoster && priorClip.poster
          ? priorClip.poster
          : await planBlobReference(record.poster, options, pending),
  };
}

async function readAllowedSettings(): Promise<Record<string, string>> {
  const settings: Record<string, string> = {};
  for (const key of SETTING_KEYS) {
    const value = await appStore.getSetting(key);
    const safe = value === null ? null : portableSetting(key, value);
    if (safe !== null) settings[key] = safe;
  }
  return settings;
}

async function requireRecoverySpace(required: number): Promise<void> {
  if (required <= 0) return;
  const available = await nativeLibraryFreeBytes();
  if (required + MIRROR_FREE_SPACE_RESERVE_BYTES <= available) return;
  const neededMiB = Math.ceil(required / (1024 * 1024));
  const freeMiB = Math.max(0, Math.floor(available / (1024 * 1024)));
  throw new Error(
    `The recovery copy needs ${neededMiB} MiB, but only ${freeMiB} MiB is free. Free some space and try again.`,
  );
}

async function publishSnapshot(
  records: LocalLibraryRecord[],
  previousRecords: LibrarySnapshotRecord[],
  options: LibrarySyncOptions,
): Promise<{ manifest: LibrarySnapshotManifest; bytes: number }> {
  const previous = new Map(previousRecords.map((record) => [recordKey(record), record]));
  const pending = new Map<string, PendingChunk>();
  let copied = 0;
  const snapshot: LibrarySnapshotRecord[] = [];
  for (let index = 0; index < records.length; index++) {
    throwIfAborted(options.signal);
    const record = records[index]!;
    snapshot.push(await snapshotRecord(record, previous.get(recordKey(record)), options, pending));
  }
  const required = [...pending.values()].reduce((total, chunk) => total + chunk.size, 0);
  await requireRecoverySpace(required);
  for (const chunk of pending.values()) {
    throwIfAborted(options.signal);
    const bytes = new Uint8Array(await chunk.blob.slice(chunk.offset, chunk.offset + chunk.size).arrayBuffer());
    if ((await sha256Hex(bytes)) !== chunk.sha256) throw new Error('A library file changed while the recovery copy was being prepared.');
    await ensureChunk(bytes, chunk.sha256);
    copied += chunk.size;
    progress(options, 'write', copied / Math.max(1, required), 'Updating the recovery copy…');
  }
  sortedRecords(snapshot);
  const settings = await readAllowedSettings();
  const actor = currentLibraryActor();
  const manifest = await createLibraryManifest(snapshot, settings, { build: BUILD_ID, writer: actor });
  const text = JSON.stringify(manifest);
  await nativeReplaceText(`${NATIVE_LIBRARY_HEADS}/${actor}.json`, text);
  await nativeReplaceText(NATIVE_LIBRARY_MANIFEST, text);
  progress(options, 'write', 1, 'Recovery copy updated');
  return { manifest, bytes: new TextEncoder().encode(text).byteLength };
}

function legacyRef(value: unknown, dataEnd: number): value is BlobRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    Number.isSafeInteger((value as BlobRef).offset) &&
    Number.isSafeInteger((value as BlobRef).size) &&
    typeof (value as BlobRef).type === 'string' &&
    (value as BlobRef).offset >= LEGACY_HEAD &&
    (value as BlobRef).size >= 0 &&
    (value as BlobRef).offset + (value as BlobRef).size <= dataEnd
  );
}

async function readRangeText(path: string, offset: number, size: number): Promise<string> {
  if (size > LEGACY_INDEX_MAX_BYTES) throw new Error('The legacy recovery index is too large to migrate safely.');
  const decoder = new TextDecoder();
  const parts: string[] = [];
  for (let at = 0; at < size; at += LIBRARY_CHUNK_BYTES) {
    const end = Math.min(size, at + LIBRARY_CHUNK_BYTES);
    parts.push(decoder.decode(await nativeReadRange(path, offset + at, end - at), { stream: end < size }));
  }
  return parts.join('');
}

interface LegacyPlannedChunk {
  path: string;
  sha256: string;
  size: number;
  offset: number;
  missing: boolean;
}

async function planLegacyBlob(
  path: string,
  ref: BlobRef,
  options: LibrarySyncOptions,
  planned: Map<string, LegacyPlannedChunk>,
): Promise<LibraryBlobRef> {
  const chunks: LibraryBlobRef['chunks'] = [];
  for (let offset = 0; offset < ref.size; offset += LIBRARY_CHUNK_BYTES) {
    throwIfAborted(options.signal);
    const size = Math.min(LIBRARY_CHUNK_BYTES, ref.size - offset);
    const sourceOffset = ref.offset + offset;
    const bytes = await nativeReadRange(path, sourceOffset, size);
    if (bytes.byteLength !== size) throw new Error('The previous recovery file is incomplete.');
    const sha256 = await sha256Hex(bytes);
    const chunkPath = `${NATIVE_LIBRARY_CHUNKS}/${sha256}.bin`;
    const existing = planned.get(chunkPath);
    if (existing && existing.size !== size) throw new Error('The previous recovery file contains a chunk hash collision.');
    if (!existing) {
      planned.set(chunkPath, {
        path: chunkPath,
        sha256,
        size,
        offset: sourceOffset,
        missing: !(await verifyExistingChunk(chunkPath, size, sha256)),
      });
    }
    chunks.push({ path: chunkPath, size, sha256 });
    progress(options, 'read', (offset + size) / Math.max(1, ref.size), 'Migrating the previous recovery file…');
  }
  return { size: ref.size, type: ref.type, chunks };
}

async function migrateLegacyRecovery(options: LibrarySyncOptions): Promise<LibrarySnapshotManifest | null> {
  const info = await nativeFileInfo(NATIVE_LIBRARY_LEGACY_FILE);
  if (!info) return null;
  if (info.size < LEGACY_HEAD + LEGACY_TAIL) throw new Error('The previous recovery file is incomplete.');
  const head = await nativeReadRange(NATIVE_LIBRARY_LEGACY_FILE, 0, LEGACY_HEAD);
  const tail = await nativeReadRange(NATIVE_LIBRARY_LEGACY_FILE, info.size - LEGACY_TAIL, LEGACY_TAIL);
  if (!LEGACY_MAGIC.every((byte, index) => head[index] === byte) || !LEGACY_MAGIC.every((byte, index) => tail[index + 4] === byte)) {
    throw new Error('The previous recovery file is damaged.');
  }
  const format = new DataView(head.buffer).getUint32(LEGACY_MAGIC.length, true);
  const indexLength = new DataView(tail.buffer).getUint32(0, true);
  if (format !== 1 || !Number.isSafeInteger(indexLength) || indexLength <= 0 || indexLength > LEGACY_INDEX_MAX_BYTES) {
    throw new Error('The previous recovery format is not supported.');
  }
  const dataEnd = info.size - LEGACY_TAIL - indexLength;
  if (dataEnd < LEGACY_HEAD) throw new Error('The previous recovery index is damaged.');
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await readRangeText(NATIVE_LIBRARY_LEGACY_FILE, dataEnd, indexLength)) as Record<string, unknown>;
  } catch {
    throw new Error('The previous recovery index cannot be read.');
  }
  if (!raw || typeof raw.app !== 'string' || !['reelforge', 'reelly', 'reelly?'].includes(raw.app.toLowerCase()) || !Array.isArray(raw.projects) || !Array.isArray(raw.folders)) {
    throw new Error('The previous recovery index is not a Reelly? backup.');
  }
  const records: LibrarySnapshotRecord[] = [];
  const planned = new Map<string, LegacyPlannedChunk>();
  for (const value of raw.projects) {
    if (isProject(value)) {
      const project = normalizeProjectMakeup(value);
      records.push({ kind: 'project', id: project.id, version: legacyLibraryVersion(project.updatedAt), deleted: false, value: project });
    }
  }
  for (const value of raw.folders) {
    if (isFolder(value)) records.push({ kind: 'folder', id: value.id, version: legacyLibraryVersion(value.createdAt), deleted: false, value });
  }
  if (Array.isArray(raw.media)) {
    for (const entry of raw.media) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        isAsset((entry as { asset?: unknown }).asset) &&
        legacyRef((entry as { file?: unknown }).file, dataEnd)
      ) {
        const { asset, file } = entry as { asset: NonNullable<typeof entry.asset>; file: BlobRef };
        records.push({
          kind: 'media',
          id: asset.id,
          version: legacyLibraryVersion(asset.createdAt),
          deleted: false,
          value: asset,
          file: await planLegacyBlob(NATIVE_LIBRARY_LEGACY_FILE, file, options, planned),
        });
      }
    }
  }
  if (Array.isArray(raw.clips)) {
    for (const entry of raw.clips) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        isClipMeta((entry as { meta?: unknown }).meta) &&
        legacyRef((entry as { file?: unknown }).file, dataEnd) &&
        ((entry as { poster?: unknown }).poster === null || legacyRef((entry as { poster?: unknown }).poster, dataEnd))
      ) {
        const { meta, file, poster } = entry as { meta: NonNullable<typeof entry.meta>; file: BlobRef; poster: BlobRef | null };
        records.push({
          kind: 'clip',
          id: meta.id,
          version: legacyLibraryVersion(meta.createdAt),
          deleted: false,
          value: meta,
          file: await planLegacyBlob(NATIVE_LIBRARY_LEGACY_FILE, file, options, planned),
          poster: poster ? await planLegacyBlob(NATIVE_LIBRARY_LEGACY_FILE, poster, options, planned) : null,
        });
      }
    }
  }
  const missing = [...planned.values()].filter((chunk) => chunk.missing);
  const requiredBytes = missing.reduce((total, chunk) => total + chunk.size, 0);
  await requireRecoverySpace(requiredBytes);
  let copied = 0;
  for (const chunk of missing) {
    throwIfAborted(options.signal);
    const bytes = await nativeReadRange(NATIVE_LIBRARY_LEGACY_FILE, chunk.offset, chunk.size);
    if (bytes.byteLength !== chunk.size || (await sha256Hex(bytes)) !== chunk.sha256) {
      throw new Error('A previous recovery file changed while its chunks were being prepared.');
    }
    await ensureChunk(bytes, chunk.sha256);
    copied += chunk.size;
    progress(options, 'write', copied / Math.max(1, requiredBytes), 'Migrating the previous recovery file…');
  }
  const settings: Record<string, string> = {};
  if (typeof raw.settings === 'object' && raw.settings !== null) {
    for (const key of SETTING_KEYS) {
      const value = (raw.settings as Record<string, unknown>)[key];
      if (typeof value === 'string') {
        const safe = portableSetting(key, value);
        if (safe !== null) settings[key] = safe;
      }
    }
  }
  sortedRecords(records);
  const actor = currentLibraryActor();
  const manifest = await createLibraryManifest(records, settings, { build: BUILD_ID, writer: actor });
  const text = JSON.stringify(manifest);
  await nativeReplaceText(NATIVE_LIBRARY_MANIFEST, text);
  return manifest;
}

function referencedChunkPaths(records: LibrarySnapshotRecord[]): Set<string> {
  const paths = new Set<string>();
  const add = (ref: LibraryBlobRef | null) => {
    for (const chunk of ref?.chunks ?? []) paths.add(chunk.path);
  };
  for (const record of records) {
    if (record.deleted) continue;
    if (record.kind === 'media') add(record.file);
    if (record.kind === 'clip') {
      add(record.file);
      add(record.poster);
    }
  }
  return paths;
}

async function cleanupOldChunks(records: LibrarySnapshotRecord[]): Promise<void> {
  const entries = await nativeDirectory(NATIVE_LIBRARY_CHUNKS);
  const cutoff = Date.now() - CLEANUP_AGE_MS;
  const used = referencedChunkPaths(records);
  await Promise.all(
    entries
      .filter(
        (entry) =>
          entry.type === 'file' &&
          (entry.name.startsWith('.') ||
            entry.name.endsWith('.writing') ||
            (entry.mtime < cutoff && !used.has(`${NATIVE_LIBRARY_CHUNKS}/${entry.name}`))),
      )
      .map((entry) => nativeRemoveFile(`${NATIVE_LIBRARY_CHUNKS}/${entry.name}`).catch(() => undefined)),
  );
}

async function sync(options: LibrarySyncOptions, passes = 0): Promise<LibrarySyncResult> {
  if (!isNative()) return { restored: 0, mirrored: false, records: 0, recoveryComplete: true };
  if ((await nativeDocumentsPermission()) !== 'granted') {
    return { restored: 0, mirrored: false, records: 0, recoveryComplete: false, permissionRequired: true };
  }
  let recoveryRead: Awaited<ReturnType<typeof readRecoveryManifests>>;
  try {
    recoveryRead = await readRecoveryManifests(options);
  } catch (error) {
    if (isAbortError(error)) throw error;
    if (isDocumentsPermissionError(error)) {
      return {
        restored: 0,
        mirrored: false,
        records: 0,
        recoveryComplete: false,
        permissionRequired: true,
        warning: friendlyError(error),
      };
    }
    return {
      restored: 0,
      mirrored: false,
      records: 0,
      recoveryComplete: false,
      warning: friendlyError(error),
    };
  }
  if (recoveryRead?.complete !== false) {
    try {
      const interrupted = await nativeDirectory(NATIVE_LIBRARY_CHUNKS);
      await Promise.all(
        interrupted
          .filter((entry) => entry.type === 'file' && (entry.name.startsWith('.') || entry.name.endsWith('.writing')))
          .map((entry) => nativeRemoveFile(`${NATIVE_LIBRARY_CHUNKS}/${entry.name}`).catch(() => undefined)),
      );
    } catch (error) {
      if (isAbortError(error)) throw error;
      console.warn('Could not clean interrupted recovery chunk writes.', error);
    }
  }
  let recovery = recoveryRead;
  const incomplete = recoveryRead?.complete === false || recoveryRead?.aliasWarning !== undefined;
  if (!incomplete && (!recovery || (!recovery.records.length && !recovery.token))) {
    try {
      const legacy = await migrateLegacyRecovery(options);
      if (legacy) recovery = { ...mergeSnapshotRecords([legacy]), complete: true };
    } catch (error) {
      if (isAbortError(error)) throw error;
      return {
        restored: 0,
        mirrored: false,
        records: (await listLocalLibraryRecords()).length,
        recoveryComplete: false,
        ...(isDocumentsPermissionError(error) ? { permissionRequired: true } : {}),
        warning: friendlyError(error),
      };
    }
  }

  let restored = 0;
  let skipped = 0;
  let firstSkip: unknown = null;
  if (recovery) {
    const local = new Map((await listLocalLibraryRecords()).map((record) => [recordKey(record), record]));
    for (const record of recovery.records) {
      throwIfAborted(options.signal);
      const current = local.get(recordKey(record));
      if (current || record.deleted) continue;
      try {
        if (await mergeSnapshotRecord(record, options)) restored++;
      } catch (error) {
        if (isAbortError(error)) throw error;
        // A damaged file costs only its own record; everything else is still restored.
        console.warn(`Could not restore ${record.kind} ${record.id}`, error);
        skipped++;
        firstSkip ??= error;
      }
    }
    for (const [key, value] of Object.entries(recovery.settings)) {
      if ((await appStore.getSetting(key)) === null) await appStore.setSetting(key, value);
    }
  }

  if (skipped > 0) {
    // Publishing now would drop the unrestored records from the manifest and eventually delete their chunks.
    const records = (await listLocalLibraryRecords()).length;
    if (incomplete && isDocumentsPermissionError(recoveryRead?.failure)) {
      return {
        restored,
        mirrored: false,
        records,
        recoveryComplete: false,
        skipped,
        permissionRequired: true,
        warning: friendlyError(recoveryRead?.failure),
      };
    }
    return {
      restored,
      mirrored: false,
      records,
      recoveryComplete: false,
      skipped,
      warning: friendlyError(incomplete && recoveryRead?.failure ? recoveryRead.failure : firstSkip),
    };
  }

  if (incomplete) {
    // A readable subset can be restored, but publishing it could erase records hidden by unreadable heads.
    const records = (await listLocalLibraryRecords()).length;
    if (isDocumentsPermissionError(recoveryRead?.failure)) {
      return {
        restored,
        mirrored: false,
        records,
        recoveryComplete: false,
        permissionRequired: true,
        warning: friendlyError(recoveryRead?.failure),
      };
    }
    return {
      restored,
      mirrored: false,
      records,
      recoveryComplete: false,
      warning: recoveryRead?.failure ? friendlyError(recoveryRead.failure) : 'Some recovery manifests could not be read.',
    };
  }

  const revision = libraryRevision();
  const records = (await listLocalLibraryRecords()).sort((a, b) => recordKey(a).localeCompare(recordKey(b)));
  const token = recovery?.token ?? '';
  if (passes < 2 && libraryRevision() !== revision) return sync(options, passes + 1);
  const unchanged =
    stored(IMPORTED_SNAPSHOT_KEY) === token && stored(MIRRORED_REVISION_KEY) === (revision ?? 'untracked') && token !== '';
  if (records.length > 0 && unchanged) {
    return {
      restored,
      mirrored: false,
      records: records.length,
      recoveryComplete: true,
      ...(recoveryRead?.aliasWarning ? { warning: friendlyError(recoveryRead.aliasWarning) } : {}),
    };
  }
  if (records.length === 0 && recovery === null) {
    return { restored, mirrored: false, records: 0, recoveryComplete: true };
  }

  let published: Awaited<ReturnType<typeof publishSnapshot>>;
  try {
    published = await publishSnapshot(records, recovery?.records ?? [], options);
  } catch (error) {
    if (isAbortError(error)) throw error;
    console.error('Could not publish the recovery copy after completing the recovery merge.', error);
    return {
      restored,
      mirrored: false,
      records: records.length,
      recoveryComplete: true,
      warning: friendlyError(error),
    };
  }
  remember(MIRRORED_REVISION_KEY, revision ?? 'untracked');
  let mirrorMaintenanceWarning: unknown;
  try {
    const latest = await readRecoveryManifests(options);
    if (latest?.complete !== false) {
      remember(IMPORTED_SNAPSHOT_KEY, latest?.token ?? `${published.manifest.writer}:${published.manifest.recordsHash}`);
      if (latest) await cleanupOldChunks(latest.records);
    } else {
      mirrorMaintenanceWarning = latest.failure;
    }
  } catch (error) {
    if (isAbortError(error)) throw error;
    console.error('Could not verify or clean the published recovery copy.', error);
    mirrorMaintenanceWarning = error;
  }
  if (passes < 2 && libraryRevision() !== revision) return sync(options, passes + 1);
  const warning = recoveryRead?.aliasWarning ?? mirrorMaintenanceWarning;
  return {
    restored,
    mirrored: true,
    records: records.length,
    recoveryComplete: true,
    ...(warning ? { warning: friendlyError(warning) } : {}),
  };
}

/** Serializes concurrent sync requests and exposes bounded progress. */
export function syncNativeLibrary(options: LibrarySyncOptions = {}): Promise<LibrarySyncResult> {
  syncing ??= sync(options).finally(() => {
    syncing = null;
  });
  return syncing;
}

/** Starts startup recovery and debounced mirror refreshes after durable Android library writes. */
export function startNativeLibraryMirror(): void {
  if (mirrorStarted || typeof window === 'undefined' || !isNative()) return;
  mirrorStarted = true;
  const run = () => {
    mirrorTimer = undefined;
    if (mirrorSyncing) return;
    mirrorSyncing = true;
    mirrorRequested = false;
    void syncNativeLibrary({
      onProgress: (progress) => window.dispatchEvent(new CustomEvent(LIBRARY_SYNC_PROGRESS_EVENT, { detail: progress })),
    })
      .then((result) => {
        window.dispatchEvent(new CustomEvent(LIBRARY_SYNC_PROGRESS_EVENT, { detail: null }));
        if (result.warning) window.dispatchEvent(new CustomEvent(LIBRARY_SYNC_ERROR_EVENT, { detail: result.warning }));
      })
      .catch((error) => {
        console.error('Could not synchronize the Reelly? recovery library.', error);
        window.dispatchEvent(new CustomEvent(LIBRARY_SYNC_PROGRESS_EVENT, { detail: null }));
        window.dispatchEvent(new CustomEvent(LIBRARY_SYNC_ERROR_EVENT, { detail: friendlyError(error) }));
      })
      .finally(() => {
        mirrorSyncing = false;
        if (mirrorRequested && !mirrorTimer) mirrorTimer = setTimeout(run, 1200);
      });
  };
  const queue = () => {
    mirrorRequested = true;
    if (mirrorSyncing) return;
    clearTimeout(mirrorTimer);
    mirrorTimer = setTimeout(run, 1200);
  };
  window.addEventListener(LIBRARY_CHANGED_EVENT, queue);
  window.addEventListener('online', queue);
  queue();
}
