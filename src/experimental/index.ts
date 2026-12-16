/**
 * `@experimental` in ReelForge Experimental (`--mode experimental`): the Experimental features section. Only that
 * build includes anything from this folder (see README.md here); every other build gets ./off.ts instead.
 */
import { ExperimentalButton } from './ExperimentalSheet';
import { LibraryScanButton } from './LibraryScanButton';
import { resolveLibrarySetup } from './libraryConnect';
import { socialDownload } from './socialDownload';
import type { Experimental } from './types';
import { youTubeDownload } from './youtubeDownload';

export type { SocialLink, YouTubeDownloadedSection } from './types';

export const experimental: Experimental = {
  YouTubeDownload: youTubeDownload,
  SocialDownload: socialDownload,
  HomeButton: ExperimentalButton,
  LibraryConnect: { resolve: resolveLibrarySetup, ScanButton: LibraryScanButton },
};
