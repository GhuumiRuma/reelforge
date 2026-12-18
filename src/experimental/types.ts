import type { ComponentType } from 'react';
import type { BackupExtra } from '../lib/backup/backup';
import type { LibrarySettings } from '../lib/cloud/storage/cloudLibrary';

/** A feature Reelly? Experimental is trying, as its Experimental features sheet lists it. */
export interface ExperimentalFeature {
  id: string;
  name: string;
  /** One or two sentences: what it does and how to try it. */
  description: string;
  /**
   * The `Experimental` slot this feature needs. The sheet leaves the feature out of builds where that slot is null,
   * such as an experimental build of a checkout without the private downloaders.
   */
  requires?: keyof Experimental;
}

/** Requested output kind, quality ceiling, cancellation, and progress reporting for a YouTube download. */
export interface YouTubeDownloadOptions {
  kind: 'video' | 'audio';
  /** largest picture height to download */
  maxHeight: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number, label: string) => void;
}

/** A YouTube download, with separate picture/sound blobs when an adaptive stream pair was selected. */
export interface YouTubeDownloaded {
  /** a picture-only file, a sound-only file, or one file with both */
  video: Blob | null;
  audio: Blob | null;
  title: string;
  channel: string;
  duration: number;
}

/** The picture and/or sound of one section, as playable fragmented MP4 files that begin at `origin`. */
export interface YouTubeDownloadedSection extends YouTubeDownloaded {
  /** Source time, in seconds, at which the downloaded files begin. */
  origin: number;
}

/** One resolved direct stream; Android can hand this URL to DownloadManager without the WebView. */
export interface PreparedYouTubeStream {
  url: string;
  mime: string;
  bytes?: number;
  /** Byte ranges of the initialization segment and segment index, which make a section downloadable. */
  init?: { start: number; end: number };
  index?: { start: number; end: number };
}

/** Fully resolved YouTube streams and metadata, ready for either WebView or system downloading. */
export interface PreparedYouTubeDownload {
  video: PreparedYouTubeStream | null;
  audio: PreparedYouTubeStream | null;
  title: string;
  channel: string;
  duration: number;
}

/** A TikTok or Instagram site that can be downloaded from. */
export type SocialSite = 'tiktok' | 'instagram';

/** Parsed public post identity normalized enough for the matching network extractor. */
export interface SocialLink {
  site: SocialSite;
  /** the link as https, without tracking junk the sites don't need */
  url: string;
}

/** Download limits, cancellation, and progress reporting for a TikTok or Instagram post. */
export interface SocialDownloadOptions {
  /** largest picture height to choose, when the site offers several */
  maxHeight?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number | null, label: string) => void;
}

/** Successfully downloaded social bytes and their display metadata. */
export interface SocialDownloaded {
  /** an MP4 with picture and sound */
  blob: Blob;
  title: string;
  author: string;
}

/** A resolved public post whose direct candidate URLs can be handed to Android DownloadManager. */
export interface PreparedSocialDownload {
  title: string;
  author: string;
  videoUrls: string[];
  headers: Record<string, string>;
}

/**
 * Everything the rest of the app sees of the Experimental features section, through `@experimental`. The
 * experimental build gets ./index.ts and every other build gets ./off.ts, so both must give the same shape.
 */
export interface Experimental {
  /**
   * Downloading from TikTok and Instagram, in the Clip studio. Null outside the experimental build, where a link
   * to either isn't recognized and nothing is downloaded.
   */
  SocialDownload: {
    /** A TikTok or Instagram post link; null for anything else. */
    parse(text: string): SocialLink | null;
    /** The site's display name, such as TikTok. */
    siteName(site: SocialSite): string;
    /** Whether `error` is an expected download failure whose message is suitable to show. */
    isError(error: unknown): error is Error;
    /** The post's video, downloaded through Android networking. */
    download(link: SocialLink, options: SocialDownloadOptions): Promise<SocialDownloaded>;
    /** Resolves direct video addresses for Android's system downloader without transferring the file. */
    prepare(link: SocialLink, options: SocialDownloadOptions): Promise<PreparedSocialDownload>;
  } | null;
  /**
   * Downloading from YouTube, in the Clip studio. Null outside the experimental build, where a YouTube link can be
   * watched and its times marked, but nothing is downloaded.
   */
  YouTubeDownload: {
    /** The whole video (or only its sound), downloaded in the WebView. */
    download(id: string, options: YouTubeDownloadOptions): Promise<YouTubeDownloaded>;
    /** Only the segments that cover `start`–`end`; throws when the stream can't be cut that way. */
    downloadSection(id: string, options: YouTubeDownloadOptions, start: number, end: number): Promise<YouTubeDownloadedSection>;
    /** Resolves direct stream addresses for Android's system downloader without transferring the files. */
    prepare(id: string, options: YouTubeDownloadOptions): Promise<PreparedYouTubeDownload>;
  } | null;
  /** The home screen header's button for the Experimental features sheet; null outside the experimental build. */
  HomeButton: ComponentType | null;
  /** Streamlined cloud library connect on the Connect cloud library sheet; null outside the experimental build. */
  LibraryConnect: {
    /** Settings for a pasted or scanned setup code, or a library address. */
    resolve(text: string, signal?: AbortSignal): Promise<LibrarySettings>;
    /** Fills the setup field from Stream Studio's QR code; renders nothing where the camera can't read QR codes. */
    ScanButton: ComponentType<{ disabled?: boolean; onScan: (code: string) => void }>;
  } | null;
  /**
   * The Newsroom: a presenter's desk with a show rundown, scripts, a teleprompter and recording, opened from Home.
   * Null outside the experimental build, where there is no Newsroom to open and no button for it.
   */
  Newsroom: {
    /** The screen for the `#/newsroom` route. */
    Screen: ComponentType;
    /** Home's button for it, laid out like the other buttons in Home's actions. */
    HomeButton: ComponentType;
  } | null;
  /**
   * The data experimental features keep of their own, which a backup carries and a restore merges back (see
   * `BackupExtra`): the Newsroom's shows, scripts and takes. Empty outside the experimental build.
   */
  BackupExtras: readonly BackupExtra[];
}
