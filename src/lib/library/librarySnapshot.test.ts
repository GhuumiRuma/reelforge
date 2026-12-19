import { describe, expect, it } from 'vitest';
import { imageItem, newProject } from '../editor/defaults';
import { LIBRARY_CHUNK_PREFIX, LIBRARY_CHUNK_SPARES, compareLibraryVersions, createLibraryManifest, libraryChunkPath, parseLibraryManifest, sha256Hex } from './librarySnapshot';

describe('the versioned recovery manifest', () => {
  const version = { clock: 1234, actor: 'stable' };

  it('round-trips records and settings with an integrity hash', async () => {
    const project = newProject('Recovered');
    const manifest = await createLibraryManifest([{ kind: 'project', id: project.id, deleted: false, version, value: project }], { 'rf-theme': 'dark' }, {
      build: 'test',
      writer: 'stable',
      createdAt: 42,
    });
    await expect(parseLibraryManifest(JSON.stringify(manifest))).resolves.toEqual(manifest);
  });

  it('rejects altered records and settings', async () => {
    const project = newProject('Original');
    const manifest = await createLibraryManifest([{ kind: 'project', id: project.id, deleted: false, version, value: project }], {}, {
      build: 'test',
      writer: 'stable',
    });

    const changed = structuredClone(manifest);
    changed.records[0] = { kind: 'project', id: project.id, deleted: true, version };
    await expect(parseLibraryManifest(JSON.stringify(changed))).rejects.toThrow('integrity check failed');

    const settings = structuredClone(manifest);
    settings.settings['rf-theme'] = 'light';
    await expect(parseLibraryManifest(JSON.stringify(settings))).rejects.toThrow('integrity check failed');
  });

  it('checks legacy project hashes before migrating makeup', async () => {
    const project = newProject('Legacy');
    const image = imageItem({
      id: 'photo',
      name: 'photo.jpg',
      kind: 'image',
      mime: 'image/jpeg',
      size: 1,
      duration: 0,
      width: 100,
      height: 100,
      hasAudio: false,
      canDecodeVideo: true,
      canDecodeAudio: false,
      createdAt: 1,
    });
    image.makeup = {
      lips: { color: '#aa2244', amount: 0.7 },
      blush: { color: '#ee7788', amount: 0.4 },
      eyeshadow: { color: '#7755aa', amount: 0.3 },
    } as NonNullable<typeof image.makeup>;
    project.main.push(image);
    const manifest = await createLibraryManifest(
      [{ kind: 'project', id: project.id, deleted: false, version, value: project }],
      {},
      { build: 'test', writer: 'stable' },
    );

    const parsed = await parseLibraryManifest(JSON.stringify(manifest));
    const record = parsed.records[0]!;
    if (record.deleted || record.kind !== 'project') throw new Error('Expected project');
    expect(record.value.main[0]).toHaveProperty('makeup.foundation.amount', 0);
    expect(image.makeup).not.toHaveProperty('foundation');
  });

  it('rejects malformed chunk paths before filesystem access', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const digest = await sha256Hex(bytes);
    const manifest = await createLibraryManifest(
      [
        {
          kind: 'media',
          id: 'asset',
          deleted: false,
          version,
          value: {
            id: 'asset',
            name: 'clip.mp4',
            kind: 'video',
            mime: 'video/mp4',
            size: 3,
            duration: 1,
            width: 720,
            height: 1280,
            hasAudio: true,
            canDecodeVideo: true,
            canDecodeAudio: true,
            createdAt: 1,
          },
          file: {
            size: 3,
            type: 'video/mp4',
            chunks: [{ path: `${LIBRARY_CHUNK_PREFIX}${digest}.bin`, size: 3, sha256: digest }],
          },
        },
      ],
      {},
      { build: 'test', writer: 'stable' },
    );
    const malicious = structuredClone(manifest);
    const media = malicious.records[0]!;
    if (media.deleted || media.kind !== 'media') throw new Error('Expected media');
    media.file.chunks[0]!.path = '../private.bin';
    await expect(parseLibraryManifest(JSON.stringify(malicious))).rejects.toThrow('invalid record');
  });

  it('accepts spare chunk names only for the chunk’s own digest', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const digest = await sha256Hex(bytes);
    const withChunkPath = (path: string) => createLibraryManifest(
      [{
        kind: 'media',
        id: 'asset',
        deleted: false,
        version,
        value: {
          id: 'asset', name: 'clip.mp4', kind: 'video', mime: 'video/mp4', size: 3, duration: 1, width: 720, height: 1280,
          hasAudio: true, canDecodeVideo: true, canDecodeAudio: true, createdAt: 1,
        },
        file: { size: 3, type: 'video/mp4', chunks: [{ path, size: 3, sha256: digest }] },
      }],
      {},
      { build: 'test', writer: 'stable' },
    ).then((manifest) => parseLibraryManifest(JSON.stringify(manifest)));

    await expect(withChunkPath(libraryChunkPath(digest, LIBRARY_CHUNK_SPARES))).resolves.toBeTruthy();
    await expect(withChunkPath(`${LIBRARY_CHUNK_PREFIX}${digest}-${LIBRARY_CHUNK_SPARES + 1}.bin`)).rejects.toThrow('invalid record');
    await expect(withChunkPath(libraryChunkPath('0'.repeat(64), 1))).rejects.toThrow('invalid record');
  });

  it('orders logical versions deterministically across packages', () => {
    expect(compareLibraryVersions({ clock: 2, actor: 'a' }, { clock: 1, actor: 'z' })).toBeGreaterThan(0);
    expect(compareLibraryVersions({ clock: 2, actor: 'b' }, { clock: 2, actor: 'a' })).toBeGreaterThan(0);
    expect(compareLibraryVersions({ clock: 2, actor: 'a' }, { clock: 2, actor: 'a' })).toBe(0);
  });
});
