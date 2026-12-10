import type { ExperimentalFeature } from './types';

/**
 * What ReelForge Experimental is trying, in the order its Experimental features sheet lists them. Add a feature
 * when it's ready to try, and take it out when it moves to the public app.
 */
export const FEATURES: readonly ExperimentalFeature[] = [
  {
    id: 'library-quick-connect',
    name: 'Quicker cloud library connect',
    description:
      "In Settings → Cloud storage, scan the QR code from Stream Studio's Use this library in ReelForge card, or type just the library address or name instead of pasting the setup code. Address-only connect needs a library set up or updated with Stream Studio's latest setup script.",
  },
];
