import { Capacitor, registerPlugin } from '@capacitor/core';

export interface MicrosoftStorageSettings {
  tenantId: string;
  clientId: string;
  containerUrl: string;
}

interface IdentityPlugin {
  signIn(options: { tenantId: string; clientId: string }): Promise<void>;
  getAccessToken(): Promise<{ accessToken: string }>;
  signOut(): Promise<void>;
}

const identity = registerPlugin<IdentityPlugin>('ReelForgeIdentity');
export const supportsMicrosoftStorage = () => Capacitor.getPlatform() === 'android';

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
    await Promise.race([identity.signIn({ tenantId: settings.tenantId, clientId: settings.clientId }), cancelled]);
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

export async function microsoftStorageHeaders(): Promise<Record<string, string>> {
  const { accessToken } = await identity.getAccessToken();
  if (!accessToken) throw new Error('Sign in to Microsoft again from Settings > Cloud storage.');
  return { Authorization: `Bearer ${accessToken}` };
}

export async function signOutMicrosoft(): Promise<void> {
  if (supportsMicrosoftStorage()) await identity.signOut();
}
