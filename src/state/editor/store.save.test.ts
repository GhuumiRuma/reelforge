import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Project } from '../../types';

const db = vi.hoisted(() => ({ saveProject: vi.fn() }));

vi.mock('../../lib/db', () => ({ saveProject: db.saveProject }));

function project(id = 'project'): Project {
  return {
    id,
    name: 'Before',
    createdAt: 1,
    updatedAt: 1,
    folderId: null,
    version: 1,
    aspect: '9:16',
    fps: 30,
    background: { mode: 'blur', color: '#000000', blur: 0.6 },
    main: [],
    overlays: [],
    texts: [],
    audios: [],
  };
}

async function editor() {
  vi.resetModules();
  return import('./store');
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  db.saveProject.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('retains a failed autosave for checked flushes until a newer save succeeds', async () => {
  const failure = new Error('storage full');
  db.saveProject.mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
  const { flushSaveChecked, useEditor } = await editor();

  useEditor.getState().open(project());
  useEditor.getState().apply((p) => { p.name = 'Latest'; });
  await vi.advanceTimersByTimeAsync(600);

  expect(db.saveProject).toHaveBeenCalledOnce();
  await expect(flushSaveChecked()).rejects.toThrow('storage full');
  expect(db.saveProject).toHaveBeenCalledOnce();

  useEditor.getState().apply((p) => { p.name = 'Recovered'; });
  await expect(flushSaveChecked()).resolves.toBeUndefined();
  expect(db.saveProject).toHaveBeenCalledTimes(2);
  expect(db.saveProject.mock.calls[1][0]).toMatchObject({ id: 'project', name: 'Recovered' });

  await expect(flushSaveChecked()).resolves.toBeUndefined();
  expect(db.saveProject).toHaveBeenCalledTimes(2);
});

it('keeps reporting a retained failure without starting an untracked retry', async () => {
  const failure = new Error('storage still full');
  db.saveProject.mockRejectedValue(failure);
  const { flushSaveChecked, useEditor } = await editor();

  useEditor.getState().open(project());
  useEditor.getState().apply((p) => { p.name = 'Latest'; });
  await vi.advanceTimersByTimeAsync(600);

  await expect(flushSaveChecked()).rejects.toThrow('storage still full');
  await expect(flushSaveChecked()).rejects.toThrow('storage still full');
  expect(db.saveProject).toHaveBeenCalledOnce();
});

it('lets a newer snapshot replace a failed in-flight save without rejecting the flush', async () => {
  const first = deferred();
  db.saveProject.mockReturnValueOnce(first.promise).mockResolvedValueOnce(undefined);
  const { flushSaveChecked, useEditor } = await editor();

  useEditor.getState().open(project());
  useEditor.getState().apply((p) => { p.name = 'Older'; });
  await vi.advanceTimersByTimeAsync(600);
  useEditor.getState().apply((p) => { p.name = 'Newest'; });

  const flushed = flushSaveChecked();
  first.reject(new Error('older write failed'));
  await expect(flushed).resolves.toBeUndefined();

  expect(db.saveProject).toHaveBeenCalledTimes(2);
  expect(db.saveProject.mock.calls.map(([saved]) => saved.name)).toEqual(['Older', 'Newest']);
});
