import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newProject } from '../../lib/editor/defaults';

const harness = vi.hoisted(() => ({
  saveProject: vi.fn<(project: unknown) => Promise<void>>(),
  getChange: vi.fn<(store: string, key: string) => Promise<{ deleted: boolean; version: { clock: number; actor: string } } | undefined>>(),
}));

vi.mock('../../lib/db', () => ({
  saveProject: harness.saveProject,
  db: async () => ({ get: harness.getChange }),
}));

const { flushSave, flushSaveChecked, useEditor } = await import('./store');

beforeEach(() => {
  vi.useFakeTimers();
  harness.saveProject.mockReset();
  harness.getChange.mockReset();
  harness.getChange.mockResolvedValue(undefined);
  useEditor.getState().close();
  useEditor.setState({ toasts: [] });
});

afterEach(() => {
  useEditor.getState().close();
  vi.useRealTimers();
});

describe('editor durable saves', () => {
  it('serializes writes so an older snapshot cannot finish after a newer snapshot', async () => {
    let resolveFirst!: () => void;
    harness.saveProject
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce();

    const project = newProject('First');
    useEditor.getState().open(project);
    useEditor.getState().apply((draft) => { draft.name = 'Newest'; });

    flushSave();
    useEditor.getState().apply((draft) => { draft.name = 'Later'; });
    flushSave();

    await vi.waitFor(() => expect(harness.saveProject).toHaveBeenCalledTimes(1));

    resolveFirst();
    await vi.runAllTimersAsync();
    await vi.waitFor(() => expect(harness.saveProject).toHaveBeenCalledTimes(2));

    expect(harness.saveProject).toHaveBeenCalledTimes(2);
    expect(harness.saveProject.mock.calls[1][0]).toMatchObject({ name: 'Later' });
  });

  it('clears an older failure when the newer queued save of the same project succeeds', async () => {
    let rejectFirst!: (error: Error) => void;
    harness.saveProject
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectFirst = reject; }))
      .mockResolvedValue();

    useEditor.getState().open(newProject('Original'));
    useEditor.getState().apply((draft) => { draft.name = 'Older'; });
    flushSave();
    useEditor.getState().apply((draft) => { draft.name = 'Newer'; });
    flushSave();

    await vi.waitFor(() => expect(harness.saveProject).toHaveBeenCalledTimes(1));
    rejectFirst(new Error('old write failed'));
    await flushSaveChecked();
    await flushSaveChecked();

    expect(harness.saveProject).toHaveBeenCalledTimes(2);
    expect(harness.saveProject.mock.calls[1][0]).toMatchObject({ name: 'Newer' });
  });

  it('reports an in-flight failure without retrying it', async () => {
    let rejectWrite!: (error: Error) => void;
    harness.saveProject
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectWrite = reject; }))
      .mockResolvedValue();

    useEditor.getState().open(newProject('Original'));
    useEditor.getState().apply((draft) => { draft.name = 'Unsaved'; });
    flushSave();
    await vi.waitFor(() => expect(harness.saveProject).toHaveBeenCalledTimes(1));
    const checked = flushSaveChecked();
    const assertion = expect(checked).rejects.toThrow('write failed');
    rejectWrite(new Error('write failed'));
    await assertion;
    await expect(flushSaveChecked()).rejects.toThrow('write failed');
    expect(harness.saveProject).toHaveBeenCalledTimes(1);

    useEditor.getState().apply((draft) => { draft.name = 'Recovered'; });
    await expect(flushSaveChecked()).resolves.toBeUndefined();
  });

  it.each([
    { state: 'pending', queued: false },
    { state: 'queued', queued: true },
  ])('retains project A failure when project B is $state', async ({ queued }) => {
    let rejectFirst!: (error: Error) => void;
    let resolveSecond!: () => void;
    harness.saveProject
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveSecond = resolve; }))
      .mockResolvedValue();

    const projectA = newProject('Project A');
    const projectB = newProject('Project B');
    useEditor.getState().open(projectA);
    useEditor.getState().apply((draft) => { draft.name = 'Unsaved A'; });
    flushSave();
    await vi.waitFor(() => expect(harness.saveProject).toHaveBeenCalledTimes(1));

    useEditor.getState().open(projectB);
    useEditor.getState().apply((draft) => { draft.name = 'Saved B'; });
    if (queued) flushSave();
    rejectFirst(new Error('A failed'));
    await vi.waitFor(() => expect(useEditor.getState().toasts).toHaveLength(1));

    let finished = false;
    const checked = flushSaveChecked().finally(() => { finished = true; });
    const assertion = expect(checked).rejects.toThrow('A failed');
    await vi.waitFor(() => expect(harness.saveProject).toHaveBeenCalledTimes(2));
    expect(finished).toBe(false);
    expect(harness.saveProject.mock.calls[1][0]).toMatchObject({ id: projectB.id, name: 'Saved B' });
    resolveSecond();
    await assertion;
    await expect(flushSaveChecked()).rejects.toThrow('A failed');
    expect(harness.saveProject).toHaveBeenCalledTimes(2);

    useEditor.getState().open(projectA);
    useEditor.getState().apply((draft) => { draft.name = 'Recovered A'; });
    await expect(flushSaveChecked()).resolves.toBeUndefined();
    expect(harness.saveProject).toHaveBeenCalledTimes(3);
    expect(harness.saveProject.mock.calls[2][0]).toMatchObject({ id: projectA.id, name: 'Recovered A' });
  });

  it('clears only a confirmed deleted project, not a separately renamed project', async () => {
    harness.saveProject.mockRejectedValueOnce(new Error('A failed')).mockRejectedValueOnce(new Error('B failed'));
    const projectA = newProject('Project A');
    const projectB = newProject('Project B');

    useEditor.getState().open(projectA);
    useEditor.getState().apply((draft) => { draft.name = 'Unsaved A'; });
    await expect(flushSaveChecked()).rejects.toThrow('A failed');
    useEditor.getState().open(projectB);
    useEditor.getState().apply((draft) => { draft.name = 'Unsaved B'; });
    await expect(flushSaveChecked()).rejects.toThrow('A failed');
    useEditor.getState().close();

    harness.getChange.mockImplementation(async (_store, key) =>
      key === `project\u0000${projectA.id}`
        ? { deleted: true, version: { clock: 1, actor: 'test' } }
        : { deleted: false, version: { clock: 1, actor: 'test' } },
    );
    await expect(flushSaveChecked()).rejects.toThrow('B failed');
    harness.getChange.mockResolvedValue({ deleted: true, version: { clock: 1, actor: 'test' } });
    await expect(flushSaveChecked()).resolves.toBeUndefined();
  });

  it('waits for an in-flight failure before recognizing a deletion', async () => {
    let rejectWrite!: (error: Error) => void;
    harness.saveProject.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectWrite = reject; }));
    const project = newProject('Project');
    useEditor.getState().open(project);
    useEditor.getState().apply((draft) => { draft.name = 'Unsaved'; });
    useEditor.getState().close();
    await vi.waitFor(() => expect(harness.saveProject).toHaveBeenCalledTimes(1));
    harness.getChange.mockResolvedValue({ deleted: true, version: { clock: 1, actor: 'test' } });

    let finished = false;
    const checked = flushSaveChecked().then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    rejectWrite(new Error('write failed'));
    await checked;
    expect(finished).toBe(true);
    expect(harness.getChange).toHaveBeenCalledWith('libraryChanges', `project\u0000${project.id}`);
  });

  it('retains a failure when tombstone lookup fails or the project is still open', async () => {
    harness.saveProject.mockRejectedValueOnce(new Error('write failed'));
    useEditor.getState().open(newProject('Project'));
    useEditor.getState().apply((draft) => { draft.name = 'Unsaved'; });
    // Let the write capture its baseline, then fail the checked-flush lookup.
    harness.getChange.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('read failed'));
    await expect(flushSaveChecked()).rejects.toThrow('write failed');
    harness.getChange.mockResolvedValue({ deleted: true, version: { clock: 1, actor: 'test' } });
    await expect(flushSaveChecked()).rejects.toThrow('write failed');
    useEditor.getState().close();
    await expect(flushSaveChecked()).resolves.toBeUndefined();
  });

  it('does not clear a failure while a later write begins during tombstone lookup', async () => {
    let resolveLookup!: (value: { deleted: boolean; version: { clock: number; actor: string } }) => void;
    let rejectLater!: (error: Error) => void;
    harness.saveProject
      .mockRejectedValueOnce(new Error('first failed'))
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectLater = reject; }));
    const project = newProject('Project');
    useEditor.getState().open(project);
    useEditor.getState().apply((draft) => { draft.name = 'First'; });
    await expect(flushSaveChecked()).rejects.toThrow('first failed');
    useEditor.getState().close();

    harness.getChange.mockImplementationOnce(() => new Promise((resolve) => { resolveLookup = resolve; }));
    const checked = flushSaveChecked();
    const assertion = expect(checked).rejects.toThrow('first failed');
    await vi.waitFor(() => expect(resolveLookup).toBeDefined());

    harness.getChange.mockResolvedValue({ deleted: true, version: { clock: 1, actor: 'test' } });
    useEditor.getState().open(project);
    useEditor.getState().apply((draft) => { draft.name = 'Later'; });
    useEditor.getState().close();
    await vi.waitFor(() => expect(harness.saveProject).toHaveBeenCalledTimes(2));
    resolveLookup({ deleted: true, version: { clock: 1, actor: 'test' } });
    await assertion;
    rejectLater(new Error('later failed'));
    await expect(flushSaveChecked()).rejects.toThrow('later failed');
    harness.saveProject.mockResolvedValue();
    useEditor.getState().open(project);
    useEditor.getState().apply((draft) => { draft.name = 'Recovered'; });
    await expect(flushSaveChecked()).resolves.toBeUndefined();
  });
});
