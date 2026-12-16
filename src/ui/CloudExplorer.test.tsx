import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CloudActivity } from '../lib/cloudActivity';
import { cloudActivityKey, readCloudActivity, recordCloudActivity } from '../lib/cloudActivity';
import { listCloudFiles, type CloudConnection } from '../lib/cloudAccess';
import type { CloudFile } from '../lib/cloudStorage';
import { downloadToDevice, fetchAsFiles, type DeviceDownload } from '../lib/cloudTransfer';
import { startProject } from './actions';
import { openStudioSource } from '../lib/route';
import { CloudExplorer } from './CloudExplorer';
import { StorageAccountSheet } from './StorageAccountSheet';

const harness = vi.hoisted(() => ({
  slots: [] as unknown[], cursor: 0, dirty: false,
  effects: [] as (() => void)[], connection: null as CloudConnection | null,
}));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = harness.cursor++;
    if (!(index in harness.slots)) harness.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [harness.slots[index], (value: unknown) => {
      harness.slots[index] = typeof value === 'function' ? value(harness.slots[index]) : value;
      harness.dirty = true;
    }];
  },
  useRef: (current: unknown) => {
    const index = harness.cursor++;
    return harness.slots[index] ??= { current };
  },
  useEffect: (effect: () => void, deps: unknown[]) => {
    const index = harness.cursor++;
    const previous = harness.slots[index] as unknown[] | undefined;
    if (!previous || deps.some((value, i) => !Object.is(value, previous[i]))) {
      harness.slots[index] = deps;
      harness.effects.push(effect);
    }
  },
  useMemo: (compute: () => unknown) => compute(),
  useCallback: (callback: unknown) => callback,
}));
vi.mock('react-dom', () => ({ createPortal: (node: ReactNode) => node }));
vi.mock('../lib/back', () => ({ useBack: vi.fn(), afterClosing: async () => {} }));
vi.mock('../lib/cloudAccess', () => ({
  readBrowseConnection: () => harness.connection,
  restoreBrowseConnection: async () => null,
  canBrowse: () => true,
  connectionLabel: () => 'Storage',
  listCloudFiles: vi.fn(),
}));
vi.mock('../lib/cloudTransfer', () => ({
  downloadToDevice: vi.fn(), fetchAsFiles: vi.fn(), downloadSummary: () => 'Downloaded', overallFraction: () => 0,
}));
vi.mock('../lib/haptics', () => ({ haptic: vi.fn() }));
vi.mock('../state/store', () => ({ toast: vi.fn() }));
vi.mock('./actions', () => ({ startProject: vi.fn(async () => true) }));
vi.mock('../lib/route', () => ({ goHome: vi.fn(), openStudioSource: vi.fn() }));
vi.mock('./common', () => ({ loadPrefs: (_key: string, fallback: unknown) => fallback, savePrefs: vi.fn(), Progress: () => null }));
vi.mock('./CloudFileSheet', () => ({ CloudFileSheet: () => null }));
vi.mock('./StorageAccountSheet', () => ({ StorageAccountSheet: () => null }));

const source: CloudConnection = {
  provider: 'azure-blob', account: 'account', container: 'media', containerUrl: 'https://account.blob.core.windows.net/media',
  expiresAt: 100, connectedAt: 1, remembered: false,
};
const file: CloudFile = {
  kind: 'file', name: 'clip.mp4', path: 'clip.mp4', size: 10, modified: 100, contentType: 'video/mp4',
};
interface Props {
  children?: ReactNode; entry?: CloudFile; activity?: CloudActivity; 'aria-label'?: string;
  onClick?: () => void; onClose?: () => void; onToggle?: (path: string) => void;
}
let nodes: ReactElement<Props>[];
function render() {
  harness.cursor = 0;
  harness.dirty = false;
  nodes = [];
  const visit = (node: ReactNode) => Children.forEach(node, (child) => {
    if (isValidElement<Props>(child)) { nodes.push(child); visit(child.props.children); }
  });
  visit(CloudExplorer());
  for (const effect of harness.effects.splice(0)) effect();
}
async function settle() {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
    if (harness.dirty) render();
  }
}
function find(predicate: (node: ReactElement<Props>) => boolean) {
  const node = nodes.find(predicate);
  if (!node) throw new Error('Missing explorer element');
  return node.props;
}
const row = () => find((node) => node.props.entry?.path === file.path);
async function switchSource(connection: CloudConnection) {
  find((node) => node.props['aria-label'] === 'Storage account').onClick!();
  render();
  harness.connection = connection;
  find((node) => node.type === StorageAccountSheet).onClose!();
  await settle();
}
beforeEach(() => {
  vi.clearAllMocks();
  harness.slots = [];
  harness.effects = [];
  harness.connection = source;
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  });
  vi.stubGlobal('document', { body: {} });
  vi.mocked(listCloudFiles).mockResolvedValue({ files: [file], folders: [], nextMarker: null, prefix: '' });
});
afterEach(() => vi.unstubAllGlobals());

it('keeps late download callbacks isolated by source and file revision in displayed history', async () => {
  let finish!: (value: DeviceDownload) => void;
  vi.mocked(downloadToDevice).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  render();
  await settle();
  row().onToggle!(file.path);
  render();
  find((node) => node.type === 'button' && Children.toArray(node.props.children).includes('Download')).onClick!();
  const [, , options] = vi.mocked(downloadToDevice).mock.calls[0];
  const otherSource = { ...source, containerUrl: 'https://other.blob.core.windows.net/media' };
  recordCloudActivity(cloudActivityKey(otherSource, file), 'projectCreatedAt');
  await switchSource(otherSource);
  expect(row().activity).toEqual({ projectCreatedAt: expect.any(Number) });
  options?.onSaved?.(file);
  await settle();
  expect(row().activity).toEqual({ projectCreatedAt: expect.any(Number) });
  expect(readCloudActivity(cloudActivityKey(source, file))).toEqual({ downloadedAt: expect.any(Number) });

  await switchSource(source);
  expect(row().activity?.downloadedAt).toEqual(expect.any(Number));
  vi.mocked(listCloudFiles).mockResolvedValue({ files: [{ ...file, modified: 200 }], folders: [], nextMarker: null, prefix: '' });
  find((node) => node.props['aria-label'] === 'Refresh').onClick!();
  await settle();
  options?.onSaved?.(file);
  await settle();
  expect(row().activity).toEqual({});
  finish({ saved: 1, missing: [], folder: null });
  await settle();
});

it('hands only fetched file identities to the editor without marking project creation', async () => {
  const missing = { ...file, path: 'gone.mp4', name: 'gone.mp4' };
  vi.mocked(listCloudFiles).mockResolvedValue({ files: [missing, file], folders: [], nextMarker: null, prefix: '' });
  const fetched = [new File(['video'], file.name)];
  vi.mocked(fetchAsFiles).mockResolvedValue({ files: fetched, missing: [missing] });
  render();
  await settle();
  for (const entry of [missing, file]) row().onToggle!(entry.path);
  render();
  find((node) => node.type === 'button' && Children.toArray(node.props.children).includes('Start project')).onClick!();
  await settle();
  expect(startProject).toHaveBeenCalledWith(fetched, {
    replace: true, cloudActivityKeys: [cloudActivityKey(source, file)],
  });
  expect(readCloudActivity(cloudActivityKey(source, file))).toEqual({});
});

it('opens a cloud file for extraction without starting a project or recording a download', async () => {
  vi.mocked(startProject).mockClear();
  vi.mocked(downloadToDevice).mockClear();
  const fetched = [new File(['video'], file.name, { type: 'video/mp4' })];
  vi.mocked(fetchAsFiles).mockResolvedValue({ files: fetched, missing: [] });
  render();
  await settle();
  row().onToggle!(file.path);
  render();
  find((node) => node.type === 'button' && Children.toArray(node.props.children).includes('Extract clip')).onClick!();
  await settle();
  expect(openStudioSource).toHaveBeenCalledWith(fetched[0], 'cloud');
  expect(startProject).not.toHaveBeenCalled();
  expect(downloadToDevice).not.toHaveBeenCalled();
  expect(readCloudActivity(cloudActivityKey(source, file))).toEqual({});
});
