import { describe, expect, it } from 'vitest';
import { newProject } from './defaults';
import { LIBRARY_CHUNK_PREFIX, compareLibraryVersions, createLibraryManifest, parseLibraryManifest, sha256Hex } from './librarySnapshot';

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

  it('orders logical versions deterministically across packages', () => {
    expect(compareLibraryVersions({ clock: 2, actor: 'a' }, { clock: 1, actor: 'z' })).toBeGreaterThan(0);
    expect(compareLibraryVersions({ clock: 2, actor: 'b' }, { clock: 2, actor: 'a' })).toBeGreaterThan(0);
    expect(compareLibraryVersions({ clock: 2, actor: 'a' }, { clock: 2, actor: 'a' })).toBe(0);
  });
});
