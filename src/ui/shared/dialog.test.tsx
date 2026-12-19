import React, { type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { primeKeyboard } from '../../lib/platform/device';
import type { Modal } from './Modal';
import { confirmDialog, DialogHost, menuDialog, promptDialog } from './dialog';

const view = vi.hoisted(() => vi.fn<(props: ComponentProps<typeof Modal>) => void>());
vi.mock('../../lib/platform/device', () => ({ primeKeyboard: vi.fn() }));
vi.mock('./Modal', () => ({
  Modal: (props: ComponentProps<typeof Modal>) => {
    view(props);
    return props.children;
  },
}));

afterEach(() => vi.restoreAllMocks());

it('keeps the active request until answered, then advances one dialog at a time', async () => {
  // Read the live Zustand snapshot rather than the empty server snapshot.
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_, read) => read());
  const render = () => renderToStaticMarkup(<DialogHost />);
  const answers: unknown[] = [];
  const first = confirmDialog({ title: 'Discard?' }).then((answer) => answers.push(answer));
  const second = promptDialog({ title: 'Name' }).then((answer) => answers.push(answer));
  const third = menuDialog({ items: [{ id: 'save', label: 'Save as' }] }).then((answer) => answers.push(answer));
  await Promise.resolve();
  expect(answers).toEqual([]);
  expect(primeKeyboard).not.toHaveBeenCalled();
  expect(render()).toContain('Discard?');
  const cancel = view.mock.calls.at(-1)![0].onClose;
  cancel();
  await first;
  expect(answers).toEqual([false]);
  expect(primeKeyboard).toHaveBeenCalledOnce();
  cancel();
  expect(render()).toContain('Name');
  view.mock.calls.at(-1)![0].onClose();
  await second;
  expect(answers).toEqual([false, null]);
  expect(render()).toContain('Save as');
  view.mock.calls.at(-1)![0].onClose();
  await third;
  expect(answers).toEqual([false, null, null]);
  expect(render()).toBe('');
});
