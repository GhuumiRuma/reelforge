import type { Experimental, ExperimentalFeature } from './types';

/**
 * What Reelly? Experimental is trying, in the order its Experimental features sheet lists them. Add a feature
 * when it's ready to try, and take it out when it moves to the public app.
 */
export const FEATURES: readonly ExperimentalFeature[] = [
  {
    id: 'youtube-download',
    name: 'Download from YouTube',
    description:
      'In Clip studio, open a YouTube video and tap Download to clip it. Reelly?, the website and the public APK only play YouTube links and let you mark times. Only download videos you own or have permission to use.',
    requires: 'YouTubeDownload',
  },
  {
    id: 'social-download',
    name: 'Download from TikTok and Instagram',
    description:
      'In the Android app, paste a TikTok or Instagram post link into Clip studio to download it and clip it. Reelly?, the website and the public APK don\'t download from either site. Only download videos you own or have permission to use.',
    requires: 'SocialDownload',
  },
  {
    id: 'library-quick-connect',
    name: 'Quicker cloud library connect',
    description:
      "In Settings → Cloud storage, scan the QR code from Stream Studio's Use this library in Reelly? card, or type just the library address instead of pasting the setup code. Address-only connect needs a library set up or updated with Stream Studio's latest setup script.",
  },
  {
    id: 'newsroom',
    name: 'Newsroom',
    description:
      "On Home, open the Newsroom to plan a show as a rundown of stories and write a script for each. Record a story while its script scrolls on a teleprompter that isn't in the recording, redo takes, then send a story or the whole show to the editor.",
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
