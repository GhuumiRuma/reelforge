import { beforeEach, expect, it, vi } from 'vitest';
import type { MediaAsset } from '../../types';
import { imageItem, newProject, videoItem } from '../../lib/editor/defaults';
import { DEFAULT_MAKEUP } from '../../lib/magicMirror/magicMirror';
import { captureFrame, getAsset, importFiles } from '../../lib/media';
import { useEditor, useTime } from '../../state/editor/store';
import { freezeFrame, replaceSelected } from './actions';

vi.mock('../../lib/media', () => ({ captureFrame: vi.fn(), getAsset: vi.fn(), importFiles: vi.fn() }));
vi.mock('../../lib/platform/haptics', () => ({ haptic: vi.fn() }));

const video: MediaAsset = {
  id: 'video', name: 'video.mp4', kind: 'video', mime: 'video/mp4', size: 1,
  width: 100, height: 100, duration: 5, hasAudio: false, createdAt: 1,
  canDecodeVideo: true, canDecodeAudio: false,
};
const image: MediaAsset = { ...video, id: 'image', name: 'image.jpg', kind: 'image', mime: 'image/jpeg', duration: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  useTime.setState({ time: 0 });
  vi.mocked(getAsset).mockReturnValue(video);
  vi.mocked(captureFrame).mockResolvedValue(new Blob(['frame']));
});

it.each([
  ['video', 'image'],
  ['image', 'video'],
] as const)('preserves independent makeup when replacing %s with %s', async (from, to) => {
  const project = newProject('Replace');
  const original = from === 'video' ? videoItem(video) : imageItem(image);
  original.makeup = structuredClone(DEFAULT_MAKEUP);
  project.main.push(original);
  useEditor.getState().open(project);
  useEditor.getState().select(original.id);
  vi.mocked(importFiles).mockResolvedValue({ assets: [to === 'video' ? video : image], sources: [0], errors: [] });

  await replaceSelected([new File(['media'], 'replacement')]);
  const replaced = useEditor.getState().project!.main[0];
  expect(replaced.type).toBe(to);
  if (replaced.type !== 'video' && replaced.type !== 'image') throw new Error('Expected visual media');
  expect(replaced.makeup).toEqual(original.makeup);
  expect(replaced.makeup).not.toBe(original.makeup);
  if (!replaced.makeup || 'kind' in replaced.makeup || 'kind' in original.makeup) throw new Error('Expected legacy makeup');
  expect(replaced.makeup.lips).not.toBe(original.makeup.lips);
});

it('preserves independent makeup on a freeze frame', async () => {
  const project = newProject('Freeze');
  const original = videoItem(video);
  original.makeup = structuredClone(DEFAULT_MAKEUP);
  project.main.push(original);
  useEditor.getState().open(project);
  useEditor.getState().select(original.id);
  vi.mocked(importFiles).mockResolvedValue({ assets: [image], sources: [0], errors: [] });

  await freezeFrame();
  const still = useEditor.getState().project!.main.find((item) => item.type === 'image');
  expect(still?.makeup).toEqual(original.makeup);
  expect(still?.makeup).not.toBe(original.makeup);
  if (!still?.makeup || 'kind' in still.makeup || 'kind' in original.makeup) throw new Error('Expected legacy makeup');
  expect(still.makeup.lips).not.toBe(original.makeup.lips);
});
