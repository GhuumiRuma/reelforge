import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdWakeLock } from './device';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('holdWakeLock', () => {
  it('asks for the wake lock again when the page comes back, and releases the last one', async () => {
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
    await vi.waitFor(() => expect(released).toHaveBeenCalledOnce());
    page.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);
  });
});
