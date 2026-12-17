import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { probe } from '../lib/media';
import { anyFetch } from '../lib/native';
import { takeStudioSource } from '../lib/route';
import { searchYouTube } from '../lib/youtube';
import { Studio } from './Studio';

const harness = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[], native: false }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = harness.cursor++;
    if (!(index in harness.slots)) harness.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [harness.slots[index], (value: unknown) => {
      harness.slots[index] = typeof value === 'function' ? value(harness.slots[index]) : value;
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
}));
vi.mock('../lib/media', async (original) => ({ ...await original<typeof import('../lib/media')>(), probe: vi.fn() }));
vi.mock('../lib/native', async (original) => ({ ...await original<typeof import('../lib/native')>(), anyFetch: vi.fn(), isNative: () => harness.native }));
vi.mock('../lib/db', () => ({ listFolders: vi.fn(async () => []) }));
vi.mock('../lib/route', () => ({ goHome: vi.fn(), takeStudioSource: vi.fn() }));
vi.mock('../lib/backgroundDownload', () => ({ canBackgroundDownload: () => false }));
vi.mock('../lib/hostNetwork', () => ({ hasHostNetwork: () => false }));
const net = vi.hoisted(() => ({ youtube: false }));
vi.mock('../lib/youtube', async (original) => ({
  ...await original<typeof import('../lib/youtube')>(),
  canUseYouTubeApi: () => net.youtube,
  searchYouTube: vi.fn(async () => []),
}));
vi.mock('./common', () => ({ loadPrefs: (_key: string, fallback: unknown) => fallback, savePrefs: vi.fn(), Progress: () => null, Segmented: () => null }));

interface Props {
  children?: ReactNode;
  className?: string;
  'aria-label'?: string;
  disabled?: boolean;
  onClick?: () => void;
  onChange?: (event: { target: { value: string } }) => void;
  onSubmit?: (event: { preventDefault: () => void }) => void;
}
let nodes: ReactElement<Props>[];
function render() {
  harness.cursor = 0;
  nodes = [];
  const visit = (node: ReactNode) => Children.forEach(node, (child) => {
    if (isValidElement<Props>(child)) { nodes.push(child); visit(child.props.children); }
  });
  visit(Studio());
  for (const effect of harness.effects.splice(0)) effect();
}
function find(predicate: (node: ReactElement<Props>) => boolean) {
  const node = nodes.find(predicate);
  if (!node) throw new Error('Missing Studio element');
  return node.props;
}
const recordButton = () => find((node) => node.props['aria-label'] === 'Record video snippet');
const cancel = () => find((node) => node.type === 'button' && Children.toArray(node.props.children).includes('Cancel')).onClick!();

beforeEach(() => {
  harness.slots = [];
  harness.effects = [];
  harness.native = false;
  net.youtube = false;
  vi.clearAllMocks();
  vi.mocked(takeStudioSource).mockReset().mockReturnValue(null);
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { scrollTo: vi.fn() }));
});
afterEach(() => vi.unstubAllGlobals());

it.each([false, true])('offers the screen recording action on native: %s', (native) => {
  harness.native = native;
  const start = vi.fn();
  window.addEventListener('reelforgeRecordScreen', start);
  render();
  const button = find((node) => node.props['aria-label'] === (native ? 'Screen recording help' : 'Record screen'));
  expect(button.disabled).toBe(false);
  button.onClick!();
  expect(start).toHaveBeenCalledOnce();
});

it('only plays a YouTube link outside ReelForge Experimental, even on a device that could download', () => {
  net.youtube = true;
  render();
  find((node) => node.type === 'input').onChange!({ target: { value: 'https://youtu.be/dQw4w9WgXcQ' } });
  render();
  find((node) => node.type === 'form').onSubmit!({ preventDefault: () => {} });
  render();
  const download = find((node) => node.type === 'button' && node.props.className === 'primary-btn block');
  expect(download.disabled).toBe(true);
  expect(nodes.some((node) => typeof node.props.children === 'string' && node.props.children.includes('doesn’t download from YouTube'))).toBe(true);
});

it('does not download a TikTok link outside ReelForge Experimental, even on a device that could', async () => {
  net.youtube = true;
  vi.mocked(probe).mockReturnValue(new Promise(() => {}));
  render();
  find((node) => node.type === 'input').onChange!({ target: { value: 'https://www.tiktok.com/@a/video/7000000000000000000' } });
  render();
  await (find((node) => node.type === 'form').onSubmit!({ preventDefault: () => {} }) as unknown as Promise<void>);
  render();
  const texts = nodes.map((node) => node.props.children).filter((child): child is string => typeof child === 'string');
  expect(texts.some((text) => text.includes('isn’t a YouTube video or a media file'))).toBe(true);
  expect(texts.some((text) => text.includes('Opening the TikTok post'))).toBe(false);
});

it.each([true, false])('treats a TikTok link pasted without https:// as an unsupported link, not a search (native: %s)', async (native) => {
  net.youtube = native;
  render();
  find((node) => node.type === 'input').onChange!({ target: { value: 'tiktok.com/@a/video/7000000000000000000' } });
  render();
  await (find((node) => node.type === 'form').onSubmit!({ preventDefault: () => {} }) as unknown as Promise<void>);
  render();
  const texts = nodes.map((node) => node.props.children).filter((child): child is string => typeof child === 'string');
  expect(texts.some((text) => text.includes('isn’t a YouTube video or a media file'))).toBe(true);
  expect(texts.some((text) => text.includes('Searching YouTube works'))).toBe(false);
  expect(searchYouTube).not.toHaveBeenCalled();
  expect(anyFetch).not.toHaveBeenCalled();
});

it('still searches YouTube for an ordinary phrase on a device that can', async () => {
  net.youtube = true;
  render();
  find((node) => node.type === 'input').onChange!({ target: { value: 'AC/DC live' } });
  render();
  await (find((node) => node.type === 'form').onSubmit!({ preventDefault: () => {} }) as unknown as Promise<void>);
  expect(searchYouTube).toHaveBeenCalledWith('AC/DC live');
});

it.each([false, true])('clears only the completed cloud probe after cancellation (new task: %s)', async (newTask) => {
  vi.mocked(takeStudioSource).mockReturnValueOnce({ file: new File(['video'], 'cloud.mp4'), from: 'cloud' });
  let rejectProbe!: (error: Error) => void;
  vi.mocked(probe).mockReturnValueOnce(new Promise((_resolve, reject) => { rejectProbe = reject; }));
  vi.mocked(anyFetch).mockReturnValueOnce(new Promise(() => {}));
  render();
  render();
  expect(recordButton().disabled).toBe(true);
  cancel();
  if (newTask) {
    find((node) => node.type === 'input').onChange!({ target: { value: 'https://example.com/video.mp4' } });
    render();
    find((node) => node.type === 'form').onSubmit!({ preventDefault: () => {} });
    render();
  }
  rejectProbe(new Error('Probe cancelled'));
  await Promise.resolve();
  await Promise.resolve();
  render();
  expect(recordButton().disabled).toBe(newTask);
  if (newTask) expect(nodes.some((node) => node.props.children === 'Downloading')).toBe(true);
});

it('labels only cloud sources and switches from a still to video for a screen recording', async () => {
  const asset = {
    id: 'm1', name: 'still.png', mime: 'image/png', size: 10, duration: 0, width: 300, height: 150,
    hasAudio: false, canDecodeVideo: true, canDecodeAudio: false, createdAt: 0,
  };
  const cloudNote = () => nodes.some(({ props }) => typeof props.children === 'string' && props.children.includes('Temporary cloud source'));
  vi.mocked(takeStudioSource).mockReturnValueOnce({ file: new File(['image'], asset.name), from: 'cloud' });
  vi.mocked(probe).mockResolvedValueOnce({ ...asset, kind: 'image' });
  render();
  await vi.waitFor(() => {
    render();
    expect(cloudNote()).toBe(true);
  });
  vi.mocked(takeStudioSource).mockReturnValueOnce({ file: new File(['video'], 'Screen recording.webm'), from: 'screen' });
  vi.mocked(probe).mockResolvedValueOnce({ ...asset, kind: 'video', duration: 2, mime: 'video/webm' });
  window.dispatchEvent(new Event('reelforgeStudioSource'));
  await vi.waitFor(() => {
    render();
    expect(cloudNote()).toBe(false);
    find((node) => node.type === 'button' && Children.toArray(node.props.children).includes('Save video clip'));
  });
});
