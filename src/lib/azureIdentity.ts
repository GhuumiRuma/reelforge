import { Capacitor, registerPlugin } from '@capacitor/core';

export interface MicrosoftStorageSettings {
  tenantId: string;
  clientId: string;
  containerUrl: string;
  audience?: 'library';
}

/** A sign-in Android still holds, and whether it is kept (encrypted) beyond this run of the app. */
export interface MicrosoftSession extends MicrosoftStorageSettings {
  kept: boolean;
}

interface IdentityPlugin {
  signIn(options: MicrosoftStorageSettings): Promise<void>;
  keep(): Promise<{ kept?: boolean }>;
  restore(): Promise<Partial<MicrosoftSession>>;
  getAccessToken(options?: MicrosoftStorageSettings): Promise<{ accessToken: string }>;
  signOut(): Promise<void>;
}

const identity = registerPlugin<IdentityPlugin>('ReelForgeIdentity');
export const supportsMicrosoftStorage = () => Capacitor.getPlatform() === 'android';

/**
 * Error codes the Android identity plugin rejects with: NETWORK when Microsoft can't be reached to
 * renew access (worth trying again), SIGNED_OUT when the sign-in has ended and the person must sign in again.
 */
export type IdentityErrorCode = 'NETWORK' | 'SIGNED_OUT';

export async function signInMicrosoft(settings: MicrosoftStorageSettings, signal?: AbortSignal): Promise<void> {
  if (!supportsMicrosoftStorage()) throw new Error('Microsoft storage sign-in is available in the Android app.');
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  let cancel = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => {
      void identity.signOut().then(
        () => reject(new DOMException('Cancelled', 'AbortError')),
        (error: unknown) => reject(error),
      );
    };
  });
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await Promise.race([
      identity.signIn({
        tenantId: settings.tenantId, clientId: settings.clientId, containerUrl: settings.containerUrl,
        ...(settings.audience === 'library' ? { audience: 'library' as const } : {}),
      }),
      cancelled,
    ]);
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  } catch (error) {
    if (signal?.aborted || (error as { code?: string } | null)?.code === 'CANCELLED') {
      throw new DOMException('Cancelled', 'AbortError');
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/**
 * Keeps the current sign-in after ReelForge closes. Android encrypts it with a key from its Keystore,
 * which never leaves the phone. Resolves false when it couldn't, and the sign-in lasts for this run only.
 */
export async function keepMicrosoftSignIn(): Promise<boolean> {
  if (!supportsMicrosoftStorage()) return false;
  try {
    return (await identity.keep()).kept === true;
  } catch {
    return false;
  }
}

/** The sign-in Android holds, kept from an earlier run or still alive in this one; null when there is none. */
export async function restoreMicrosoftSession(): Promise<MicrosoftSession | null> {
  if (!supportsMicrosoftStorage()) return null;
  try {
    const restored = await identity.restore();
    const { tenantId, clientId, containerUrl, kept, audience } = restored;
    return tenantId && clientId && containerUrl
      ? { tenantId, clientId, containerUrl, kept: kept === true, ...(audience ? { audience } : {}) } : null;
  } catch {
    return null;
  }
}

export async function microsoftStorageHeaders(settings?: MicrosoftStorageSettings): Promise<Record<string, string>> {
  const { accessToken } = await identity.getAccessToken(settings);
  if (!accessToken) throw Object.assign(new Error('Sign in to Microsoft again.'), { code: 'SIGNED_OUT' satisfies IdentityErrorCode });
  return { Authorization: `Bearer ${accessToken}` };
}

/** Ends the sign-in in this app, including one kept on the phone. The browser's own Microsoft sign-in stays. */
export async function signOutMicrosoft(): Promise<void> {
  if (supportsMicrosoftStorage()) await identity.signOut();
}
