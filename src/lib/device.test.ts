import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdWakeLock } from './device';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('holdWakeLock', () => {
  it('asks for the wake lock again when the page comes back, and releases each one', async () => {
    const page = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
    page.visibilityState = 'visible';
    const released = vi.fn(async () => {});
    const request = vi.fn(async () => ({ release: released }));
    vi.stubGlobal('document', page);
    vi.stubGlobal('navigator', { wakeLock: { request } });

    const release = holdWakeLock();
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(1);
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);

    release();
    await vi.waitFor(() => expect(released).toHaveBeenCalledTimes(2));
    page.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('releases wake locks that resolve after visibility changes or cleanup', async () => {
    const page = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
    page.visibilityState = 'visible';
    let resolveFirst!: (value: { release(): Promise<void> }) => void;
    let resolveSecond!: (value: { release(): Promise<void> }) => void;
    const first = new Promise<{ release(): Promise<void> }>((resolve) => {
      resolveFirst = resolve;
    });
    const second = new Promise<{ release(): Promise<void> }>((resolve) => {
      resolveSecond = resolve;
    });
    const firstRelease = vi.fn(async () => {});
    const secondRelease = vi.fn(async () => {});
    const request = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    vi.stubGlobal('document', page);
    vi.stubGlobal('navigator', { wakeLock: { request } });

    const release = holdWakeLock();
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));

    resolveFirst({ release: firstRelease });
    await vi.waitFor(() => expect(firstRelease).toHaveBeenCalledOnce());

    release();
    resolveSecond({ release: secondRelease });
    await vi.waitFor(() => expect(secondRelease).toHaveBeenCalledOnce());
  });
});
