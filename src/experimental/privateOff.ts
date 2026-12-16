/**
 * `@experimental-private` wherever the private code isn't present: every slot it would fill stays null. vite.config.ts and
 * tsconfig.json point `@experimental-private` at the real `./private/index.ts` only in an experimental build
 * (`--mode experimental`) of a checkout that has that folder; see README.md here.
 */
import type { Experimental } from './types';

export const privateFeatures: Pick<Experimental, 'YouTubeDownload' | 'SocialDownload'> = {
  YouTubeDownload: null,
  SocialDownload: null,
};
