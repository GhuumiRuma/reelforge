/**
 * `@experimental` in every build except Reelly? Experimental, including the public website and APK: nothing at
 * all. vite.config.ts points `@experimental` here and stops the build if any other file in this folder would be
 * part of it.
 */
import type { Experimental } from './types';

export type { SocialLink, YouTubeDownloadedSection } from './types';

export const experimental: Experimental = {
  YouTubeDownload: null,
  SocialDownload: null,
  HomeButton: null,
  LibraryConnect: null,
  Newsroom: null,
  BackupExtras: [],
};
