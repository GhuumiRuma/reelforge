import type { Experimental, ExperimentalFeature } from './types';

/**
 * What ReelForge Experimental is trying, in the order its Experimental features sheet lists them. Add a feature
 * when it's ready to try, and take it out when it moves to the public app.
 */
export const FEATURES: readonly ExperimentalFeature[] = [
  {
    id: 'youtube-download',
    name: 'Download from YouTube',
    description:
      'In Clip studio, open a YouTube video and tap Download to clip it. ReelForge, the website and the public APK only play YouTube links and let you mark times. Only download videos you own or have permission to use.',
    requires: 'YouTubeDownload',
  },
  {
    id: 'social-download',
    name: 'Download from TikTok and Instagram',
    description:
      'In the Android app, paste a TikTok or Instagram post link into Clip studio to download it and clip it. ReelForge, the website and the public APK don\'t download from either site. Only download videos you own or have permission to use.',
    requires: 'SocialDownload',
  },
  {
    id: 'library-quick-connect',
    name: 'Quicker cloud library connect',
    description:
      "In Settings → Cloud storage, scan the QR code from Stream Studio's Use this library in ReelForge card, or type just the library address instead of pasting the setup code. Address-only connect needs a library set up or updated with Stream Studio's latest setup script.",
  },
];

/**
 * The features this build can actually try: those without a `requires` slot, and those whose slot is filled in
 * `slots`. A feature listed for a missing slot would send people to something that isn't there.
 */
export function availableFeatures(
  features: readonly ExperimentalFeature[],
  slots: Partial<Record<keyof Experimental, unknown>>,
): ExperimentalFeature[] {
  return features.filter((feature) => !feature.requires || !!slots[feature.requires]);
}
