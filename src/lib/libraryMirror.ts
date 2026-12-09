import { BUILD_ID } from './build';
import { appStore } from './backupStore';
import {
  isAsset,
  isClipMeta,
  isFolder,
  isProject,
  SETTING_KEYS,
  type BlobRef,
} from './backup';
import {
  currentLibraryActor,
  hasMedia,
  libraryRevision,
  listLocalLibraryRecords,
  mergeLocalLibraryRecord,
  projectMediaIds,
} from './db';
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
  NATIVE_LIBRARY_CHUNKS,
  NATIVE_LIBRARY_HEADS,
  NATIVE_LIBRARY_LEGACY_FILE,
  NATIVE_LIBRARY_LEGACY_HEADS,
  NATIVE_LIBRARY_LEGACY_MANIFEST,
  NATIVE_LIBRARY_MANIFEST,
  nativeDirectory,
  nativeFileInfo,
  nativeMove,
  nativeReadRange,
  nativeReadText,
  nativeRemoveFile,
  nativeReplaceText,
  nativeWriteFile,
} from './native';

const MIRRORED_REVISION_KEY = 'rf-library-mirror-revision-v2';
const IMPORTED_SNAPSHOT_KEY = 'rf-library-imported-snapshot-v2';
const LEGACY_INDEX_MAX_BYTES = 64 * 1024 * 1024;
const LEGACY_HEAD = 12;
const LEGACY_TAIL = 12;
const LEGACY_MAGIC = new TextEncoder().encode('RFBACKUP');
const MAX_HEADS = 256;
const CLEANUP_AGE_MS = 30 * 24 * 60 * 60 * 1000;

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
}

let syncing: Promise<LibrarySyncResult> | null = null;
let mirrorStarted = false;
let mirrorTimer: ReturnType<typeof setTimeout> | undefined;
let mirrorSyncing = false;
let mirrorRequested = false;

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

function check(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
}

function progress(options: LibrarySyncOptions, phase: LibrarySyncProgress['phase'], value: number, label: string): void {
  options.onProgress?.({ phase, progress: Math.min(1, Math.max(0, value)), label });
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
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
): Promise<{ records: LibrarySnapshotRecord[]; settings: Record<string, string>; token: string } | null> {
  const paths = [manifestPath];
  const heads = (await nativeDirectory(headsPath))
    .filter((entry) => entry.type === 'file' && entry.name.endsWith('.json'))
    .map((entry) => `${headsPath}/${entry.name}`)
    .sort();
  if (heads.length > MAX_HEADS) throw new Error('Too many recovery heads are present for this ReelForge installation.');
  paths.push(...heads);

  const manifests: LibrarySnapshotManifest[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < paths.length; index++) {
    check(options.signal);
    const path = paths[index]!;
    const text = await nativeReadText(path, LIBRARY_MANIFEST_MAX_BYTES);
    if (text === null) continue;
    progress(options, 'read', (index + 1) / paths.length, 'Reading the recovery directory…');
    const manifest = await parseLibraryManifest(text);
    const duplicate = `${manifest.writer}:${manifest.recordsHash}`;
    if (!seen.has(duplicate)) {
      seen.add(duplicate);
      manifests.push(manifest);
    }
  }
  return manifests.length ? mergeSnapshotRecords(manifests) : null;
}

async function readRecoveryManifests(options: LibrarySyncOptions): Promise<{ records: LibrarySnapshotRecord[]; settings: Record<string, string>; token: string } | null> {
  const current = await readManifestGroup(NATIVE_LIBRARY_MANIFEST, NATIVE_LIBRARY_HEADS, options);
  if (current) return current;
  return readManifestGroup(NATIVE_LIBRARY_LEGACY_MANIFEST, NATIVE_LIBRARY_LEGACY_HEADS, options);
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
      check(options.signal);
      const bytes = await nativeReadRange(chunk.path, 0, chunk.size);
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
    if (local.kind === 'project' && !local.deleted) {
      for (const id of projectMediaIds(local.value)) {
        if (!(await hasMedia(id))) throw new Error(`Project ${local.value.name} is missing recovery media.`);
      }
    }
    const result = await mergeLocalLibraryRecord(local);
    return result === 'added' || result === 'updated';
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup();
  }
}

async function verifyExistingChunk(path: string, size: number, expectedHash: string): Promise<boolean> {
  const info = await nativeFileInfo(path);
  if (!info || info.size !== size) return false;
  if (size > LIBRARY_CHUNK_BYTES) return false;
  return (await sha256Hex(await nativeReadRange(path, 0, size))) === expectedHash;
}

async function ensureChunk(bytes: Uint8Array<ArrayBuffer>, digest = ''): Promise<string> {
  digest ||= await sha256Hex(bytes);
  const path = `${NATIVE_LIBRARY_CHUNKS}/${digest}.bin`;
  if (await verifyExistingChunk(path, bytes.byteLength, digest)) return path;
  const temporary = `${NATIVE_LIBRARY_CHUNKS}/.${digest}-${crypto.randomUUID()}.writing`;
  try {
    await nativeWriteFile(new Blob([bytes]), temporary);
    await nativeRemoveFile(path);
    await nativeMove(temporary, path);
    return path;
  } catch (error) {
    if (await verifyExistingChunk(path, bytes.byteLength, digest)) return path;
    throw error;
  } finally {
    await nativeRemoveFile(temporary).catch(() => undefined);
  }
}

async function writeBlobReference(blob: Blob, options: LibrarySyncOptions, onBytes: (bytes: number) => void): Promise<LibraryBlobRef> {
  const chunks: LibraryBlobRef['chunks'] = [];
  for (let offset = 0; offset < blob.size; offset += LIBRARY_CHUNK_BYTES) {
    check(options.signal);
    const end = Math.min(blob.size, offset + LIBRARY_CHUNK_BYTES);
    const bytes = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    const sha256 = await sha256Hex(bytes);
    chunks.push({ path: await ensureChunk(bytes, sha256), size: bytes.byteLength, sha256 });
    onBytes(bytes.byteLength);
  }
  return { size: blob.size, type: blob.type, chunks };
}

async function snapshotRecord(record: LocalLibraryRecord, options: LibrarySyncOptions, onBytes: (bytes: number) => void): Promise<LibrarySnapshotRecord> {
  if (record.deleted || record.kind === 'project' || record.kind === 'folder') return record;
  if (record.kind === 'media') {
    return { kind: record.kind, id: record.id, version: record.version, deleted: false, value: record.value, file: await writeBlobReference(record.blob, options, onBytes) };
  }
  return {
    kind: 'clip',
    id: record.id,
    version: record.version,
    deleted: false,
    value: record.value,
    file: await writeBlobReference(record.blob, options, onBytes),
    poster: record.poster ? await writeBlobReference(record.poster, options, onBytes) : null,
  };
}

async function readAllowedSettings(): Promise<Record<string, string>> {
  const settings: Record<string, string> = {};
  for (const key of SETTING_KEYS) {
    const value = await appStore.getSetting(key);
    if (value !== null) settings[key] = value;
  }
  return settings;
}

async function publishSnapshot(records: LocalLibraryRecord[], options: LibrarySyncOptions): Promise<{ manifest: LibrarySnapshotManifest; bytes: number }> {
  const total = records.reduce((sum, record) => {
    if (record.deleted || record.kind === 'project' || record.kind === 'folder') return sum;
    return sum + record.blob.size + (record.kind === 'clip' ? record.poster?.size ?? 0 : 0);
  }, 0);
  let copied = 0;
  const snapshot = [];
  for (let index = 0; index < records.length; index++) {
    check(options.signal);
    snapshot.push(
      await snapshotRecord(records[index]!, options, (bytes) => {
        copied += bytes;
        progress(options, 'write', copied / Math.max(1, total), 'Updating the recovery copy…');
      }),
    );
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

async function migrateLegacyBlob(path: string, ref: BlobRef, options: LibrarySyncOptions): Promise<LibraryBlobRef> {
  const chunks: LibraryBlobRef['chunks'] = [];
  for (let offset = 0; offset < ref.size; offset += LIBRARY_CHUNK_BYTES) {
    check(options.signal);
    const size = Math.min(LIBRARY_CHUNK_BYTES, ref.size - offset);
    const bytes = await nativeReadRange(path, ref.offset + offset, size);
    const sha256 = await sha256Hex(bytes);
    chunks.push({ path: await ensureChunk(bytes, sha256), size, sha256 });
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
  if (!raw || raw.app !== 'reelforge' || !Array.isArray(raw.projects) || !Array.isArray(raw.folders)) {
    throw new Error('The previous recovery index is not a ReelForge backup.');
  }
  const records: LibrarySnapshotRecord[] = [];
  for (const value of raw.projects) {
    if (isProject(value)) records.push({ kind: 'project', id: value.id, version: legacyLibraryVersion(value.updatedAt), deleted: false, value });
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
          file: await migrateLegacyBlob(NATIVE_LIBRARY_LEGACY_FILE, file, options),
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
          file: await migrateLegacyBlob(NATIVE_LIBRARY_LEGACY_FILE, file, options),
          poster: poster ? await migrateLegacyBlob(NATIVE_LIBRARY_LEGACY_FILE, poster, options) : null,
        });
      }
    }
  }
  const settings: Record<string, string> = {};
  if (typeof raw.settings === 'object' && raw.settings !== null) {
    for (const key of SETTING_KEYS) {
      const value = (raw.settings as Record<string, unknown>)[key];
      if (typeof value === 'string') settings[key] = value;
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
          entry.mtime < cutoff &&
          (entry.name.startsWith('.') || entry.name.endsWith('.writing') || !used.has(`${NATIVE_LIBRARY_CHUNKS}/${entry.name}`)),
      )
      .map((entry) => nativeRemoveFile(`${NATIVE_LIBRARY_CHUNKS}/${entry.name}`).catch(() => undefined)),
  );
}

async function sync(options: LibrarySyncOptions, passes = 0): Promise<LibrarySyncResult> {
  if (!isNative()) return { restored: 0, mirrored: false, records: 0 };
  let recovery = await readRecoveryManifests(options);
  if (!recovery) {
    const legacy = await migrateLegacyRecovery(options);
    if (legacy) recovery = mergeSnapshotRecords([legacy]);
  }

  let restored = 0;
  if (recovery) {
    const local = new Map((await listLocalLibraryRecords()).map((record) => [recordKey(record), record]));
    for (const record of recovery.records) {
      check(options.signal);
      const current = local.get(recordKey(record));
      if (current && compareLibraryVersions(record.version, current.version) <= 0) continue;
      if (await mergeSnapshotRecord(record, options)) restored++;
    }
    for (const [key, value] of Object.entries(recovery.settings)) {
      if ((await appStore.getSetting(key)) === null) await appStore.setSetting(key, value);
    }
  }

  const revision = libraryRevision();
  const records = (await listLocalLibraryRecords()).sort((a, b) => recordKey(a).localeCompare(recordKey(b)));
  const token = recovery?.token ?? '';
  if (passes < 2 && libraryRevision() !== revision) return sync(options, passes + 1);
  const unchanged =
    stored(IMPORTED_SNAPSHOT_KEY) === token && stored(MIRRORED_REVISION_KEY) === (revision ?? 'untracked') && token !== '';
  if (records.length > 0 && unchanged) {
    return { restored, mirrored: false, records: records.length };
  }
  if (records.length === 0 && recovery === null) return { restored, mirrored: false, records: 0 };

  const published = await publishSnapshot(records, options);
  remember(MIRRORED_REVISION_KEY, revision ?? 'untracked');
  const latest = await readRecoveryManifests(options);
  remember(IMPORTED_SNAPSHOT_KEY, latest?.token ?? `${published.manifest.writer}:${published.manifest.recordsHash}`);
  if (latest) await cleanupOldChunks(latest.records);
  if (passes < 2 && libraryRevision() !== revision) return sync(options, passes + 1);
  return { restored, mirrored: true, records: records.length };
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
      .then(() => window.dispatchEvent(new CustomEvent(LIBRARY_SYNC_PROGRESS_EVENT, { detail: null })))
      .catch((error) => {
        console.error('Could not synchronize the ReelForge recovery library.', error);
        window.dispatchEvent(new CustomEvent(LIBRARY_SYNC_PROGRESS_EVENT, { detail: null }));
        window.dispatchEvent(new CustomEvent(LIBRARY_SYNC_ERROR_EVENT, { detail: errorText(error) }));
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
