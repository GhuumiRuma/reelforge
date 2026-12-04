import { afterEach, describe, expect, it, vi } from 'vitest';
import { microsoftStorageHeaders, signInMicrosoft, signOutMicrosoft } from './azureIdentity';

const bridge = vi.hoisted(() => ({
  platform: vi.fn(() => 'android'),
  signIn: vi.fn<() => Promise<void>>(async () => {}),
  signOut: vi.fn(async () => {}),
  getAccessToken: vi.fn(async () => ({ accessToken: 'test-token' })),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: bridge.platform },
  registerPlugin: () => bridge,
}));

const settings = { tenantId: 'tenant', clientId: 'client', containerUrl: 'https://example.com/container' };

afterEach(() => {
  vi.clearAllMocks();
});

describe('Android Microsoft identity bridge', () => {
  it('passes only public-client identity settings to native sign-in', async () => {
    await signInMicrosoft(settings);
    expect(bridge.signIn).toHaveBeenCalledWith({ tenantId: 'tenant', clientId: 'client' });
    expect(await microsoftStorageHeaders()).toEqual({ Authorization: 'Bearer test-token' });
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
