import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepMicrosoftSignIn, microsoftStorageHeaders, restoreMicrosoftSession, signInMicrosoft, signOutMicrosoft } from './azureIdentity';

const bridge = vi.hoisted(() => ({
  platform: vi.fn(() => 'android'),
  signIn: vi.fn<() => Promise<void>>(async () => {}),
  signOut: vi.fn(async () => {}),
  getAccessToken: vi.fn(async () => ({ accessToken: 'test-token' })),
  keep: vi.fn(async (): Promise<{ kept?: boolean }> => ({ kept: true })),
  restore: vi.fn(async (): Promise<Record<string, unknown>> => ({})),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: bridge.platform },
  registerPlugin: () => bridge,
}));

const settings = { tenantId: 'tenant', clientId: 'client', containerUrl: 'https://example.com/container' };
const extra = { ...settings, sas: 'sv=secret', accessToken: 'stale' };

afterEach(() => {
  vi.clearAllMocks();
});

describe('Android Microsoft identity bridge', () => {
  it('passes only public-client identity settings and the container to native sign-in', async () => {
    await signInMicrosoft(extra);
    expect(bridge.signIn).toHaveBeenCalledWith(settings);
    expect(await microsoftStorageHeaders()).toEqual({ Authorization: 'Bearer test-token' });
  });

  it('reports whether Android kept the sign-in', async () => {
    expect(await keepMicrosoftSignIn()).toBe(true);
    bridge.keep.mockRejectedValueOnce(new Error('Keystore unavailable'));
    expect(await keepMicrosoftSignIn()).toBe(false);
  });

  it('carries the broker audience and exact target through sign-in, restore and token requests', async () => {
    const library = { ...settings, audience: 'library' as const };
    await signInMicrosoft(library);
    expect(bridge.signIn).toHaveBeenCalledWith(library);
    bridge.restore.mockResolvedValueOnce({ ...library, kept: true });
    expect(await restoreMicrosoftSession()).toEqual({ ...library, kept: true });
    await microsoftStorageHeaders(library);
    expect(bridge.getAccessToken).toHaveBeenCalledWith(library);
  });

  it('restores only a complete sign-in', async () => {
    bridge.restore.mockResolvedValueOnce({ ...settings, kept: true });
    expect(await restoreMicrosoftSession()).toEqual({ ...settings, kept: true });
    bridge.restore.mockResolvedValueOnce({ tenantId: 'tenant' });
    expect(await restoreMicrosoftSession()).toBeNull();
    bridge.restore.mockRejectedValueOnce(new Error('unreadable'));
    expect(await restoreMicrosoftSession()).toBeNull();
  });

  it('cancels the native pending flow and clears its session', async () => {
    bridge.signIn.mockImplementationOnce(() => new Promise(() => {}));
    const controller = new AbortController();
    const pending = signInMicrosoft(settings, controller.signal);
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge.signOut).toHaveBeenCalledOnce();
  });

  it('never opens the browser for a pre-cancelled connection', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(signInMicrosoft(settings, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge.signIn).not.toHaveBeenCalled();
  });

  it('reports a browser cancellation without treating it as a connected session', async () => {
    bridge.signIn.mockRejectedValueOnce({ code: 'CANCELLED' });
    await expect(signInMicrosoft(settings)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('keeps unsupported platforms local and reports the limitation', async () => {
    bridge.platform.mockReturnValueOnce('web');
    await expect(signInMicrosoft(settings)).rejects.toThrow(/Android app/i);
    expect(bridge.signIn).not.toHaveBeenCalled();
  });

  it('awaits native token removal on disconnect', async () => {
    await signOutMicrosoft();
    expect(bridge.signOut).toHaveBeenCalledOnce();
  });
});
