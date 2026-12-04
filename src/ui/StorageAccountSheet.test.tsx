import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveCloudConnection } from '../lib/cloudStorage';
import { Toggle } from './common';
import { StorageAccountSheet } from './StorageAccountSheet';

const harness = vi.hoisted(() => ({
  state: [] as unknown[],
  cursor: 0,
  microsoft: true,
  settings: { tenantId: 'tenant', clientId: 'client', containerUrl: 'https://account.blob.core.windows.net/backups' },
}));

// Exercise the component's event handlers in the existing Node test environment without a DOM dependency.
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: <T,>(initial: T | (() => T)) => {
    const index = harness.cursor++;
    if (!(index in harness.state)) harness.state[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
    return [harness.state[index], (value: T) => { harness.state[index] = value; }];
  },
  useRef: <T,>(initial: T) => ({ current: initial }),
  useEffect: (effect: () => unknown) => { effect(); },
}));
vi.mock('../lib/azureIdentity', () => ({ supportsMicrosoftStorage: () => harness.microsoft }));
vi.mock('../lib/cloudStorage', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/cloudStorage')>(),
  readCloudConnection: () => null,
  readMicrosoftStorageSettings: () => harness.settings,
  testCloudConnection: vi.fn(async () => {}),
  saveCloudConnection: vi.fn((connection, remembered) => ({ ...connection, remembered })),
}));
vi.mock('../state/store', () => ({ toast: vi.fn() }));
vi.mock('../lib/haptics', () => ({ haptic: vi.fn() }));
vi.mock('./common', () => ({ Sheet: () => null, Toggle: () => null, Progress: () => null }));

interface ElementProps {
  children?: ReactNode;
  checked?: boolean;
  label?: string;
  value?: string;
  onChange: (value: unknown) => void;
  onSubmit: (event: { preventDefault: () => void }) => void;
}

function render() {
  harness.cursor = 0;
  const root = StorageAccountSheet({ onClose: () => {} });
  const elements: ReactElement<ElementProps>[] = [];
  const visit = (node: ReactNode) => {
    Children.forEach(node, (child) => {
      if (!isValidElement<ElementProps>(child)) return;
      elements.push(child);
      visit(child.props.children);
    });
  };
  visit(root);
  return {
    find: (type: ReactElement['type']) => {
      const element = elements.find((candidate) => candidate.type === type);
      if (!element) throw new Error(`Missing ${String(type)}`);
      return element.props;
    },
    switchTo: (method: string) => {
      const select = elements.find((candidate) => candidate.type === 'select');
      if (!select) throw new Error('Missing connection method');
      select.props.onChange({ target: { value: method } });
      return render();
    },
  };
}

beforeEach(() => {
  harness.state = [];
  harness.microsoft = true;
  vi.clearAllMocks();
});

describe('storage credential persistence consent', () => {
  it('does not carry remembered Microsoft setup consent into SAS credentials', async () => {
    const microsoft = render();
    expect(microsoft.find(Toggle).checked).toBe(true);

    const sas = microsoft.switchTo('sas');
    expect(sas.find(Toggle).label).toBe('Remember on this device');
    expect(sas.find(Toggle).checked).toBe(false);
    sas.find('input').onChange({ target: { value: 'https://account.blob.core.windows.net/backups?se=2099-01-01&sr=c&sp=rcw&sig=test' } });
    render().find('form').onSubmit({ preventDefault: () => {} });

    await vi.waitFor(() => expect(saveCloudConnection).toHaveBeenCalledWith(expect.anything(), false));
  });

  it('honors explicit SAS consent and resets it when switching methods again', async () => {
    const sas = render().switchTo('sas');
    sas.find(Toggle).onChange(true);
    const microsoft = render().switchTo('microsoft');
    expect(microsoft.find(Toggle).checked).toBe(false);
    expect(microsoft.find('input').value).toBe(harness.settings.containerUrl);
    const switchedBack = microsoft.switchTo('sas');
    expect(switchedBack.find(Toggle).checked).toBe(false);
    switchedBack.find(Toggle).onChange(true);
    switchedBack.find('input').onChange({ target: { value: 'https://account.blob.core.windows.net/backups?se=2099-01-01&sr=c&sp=rcw&sig=test' } });
    render().find('form').onSubmit({ preventDefault: () => {} });

    await vi.waitFor(() => expect(saveCloudConnection).toHaveBeenCalledWith(expect.anything(), true));
  });

  it('starts browser SAS connections without credential persistence consent', () => {
    harness.microsoft = false;
    expect(render().find(Toggle).checked).toBe(false);
  });
});
