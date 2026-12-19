/**
 * YouTube search and video details for the Android app, and for an app that hosts Reelly? and brings its
 * own networking (see hostNetwork.ts). Browsers block these requests (CORS), so in a browser only
 * watching through YouTube's own player is available.
 *
 * This module never downloads a video and never asks for YouTube's player code, so it has nothing to
 * unscramble stream addresses with. Downloading lives in a private repository (see src/experimental/README.md) and
 * reaches the rest of the app only through `@experimental`.
 */
import type { Innertube } from 'youtubei.js/agnostic';
import { hasHostNetwork } from './platform/hostNetwork';
import { anyFetch, isNative } from './native';

/** Search/details metadata normalized from youtubei.js into app-safe plain data. */
export interface YtVideo {
  id: string;
  title: string;
  channel: string;
  /** seconds; 0 when unknown or live */
  duration: number;
  thumbnail: string;
  live?: boolean;
}

/** Expected connection, playability, or format failure whose message is suitable for UI. */
export class YouTubeError extends Error {}

/** Indicates that native or host networking required by search/download is available. */
export const canUseYouTubeApi = (): boolean => isNative() || hasHostNetwork();

/** How a session gets YouTube's player code. Only the experimental downloader supplies one. */
export interface YouTubeSessionOptions {
  /** Runs the player's signature code somewhere isolated and returns what it returns. Asking for it makes the session fetch the player. */
  evaluate?: (code: string) => Promise<Record<string, unknown>>;
}

/**
 * Shared lazy Innertube sessions; one without the player, one with it (`ready` once it has started). A failed
 * session is dropped so the next action can retry.
 */
const sessions: { plain: Promise<Innertube> | null; player: Promise<Innertube> | null; ready: Innertube | null } = { plain: null, player: null, ready: null };

/**
 * Creates or returns the YouTube client.
 *
 * `youtubei.js` supplies page/session state and `anyFetch` performs requests through Capacitor or a
 * host app. Without `evaluate`, no player is fetched: search and details need none. With it, the session
 * can also read stream addresses. A caller that doesn't need the player reuses the player session only once
 * it has started, so it never waits on or fails with one that is still starting.
 */
export function youTubeSession({ evaluate }: YouTubeSessionOptions = {}): Promise<Innertube> {
  if (!canUseYouTubeApi()) {
    return Promise.reject(new YouTubeError(evaluate ? 'Searching and downloading from YouTube works in the Android app.' : 'Searching YouTube works in the Android app.'));
  }
  const key = evaluate ? 'player' : 'plain';
  const existing = evaluate ? sessions.player : sessions.ready ? Promise.resolve(sessions.ready) : sessions.plain;
  if (existing) return existing;
  const created = (async () => {
    const { Innertube, Platform } = await import('youtubei.js/web');
    if (evaluate) {
      Platform.shim.eval = (data, env) =>
        evaluate(`${data.output}\nreturn process(${JSON.stringify(env.n ?? '')}, ${JSON.stringify(env.sp ?? '')}, ${JSON.stringify(env.sig ?? '')});`);
    }
    // The session comes from YouTube: with a visitor ID made up on the phone, YouTube answers most
    // videos with "Sign in to confirm you're not a bot". When YouTube can't be reached, the next search
    // asks again instead of keeping a made-up one.
    try {
      return await Innertube.create({ fetch: anyFetch, retrieve_player: !!evaluate, generate_session_locally: false, fail_fast: true });
    } catch (e) {
      console.warn('Could not start a YouTube session', e);
      throw new YouTubeError('Couldn’t reach YouTube. Check your connection and try again.');
    }
  })();
  sessions[key] = created;
  created.then(
    (client) => {
      if (key === 'player' && sessions.player === created) sessions.ready = client;
    },
    () => {
      if (sessions[key] === created) sessions[key] = null;
    },
  );
  return created;
}

/** Partial youtubei.js result shape used by the adapter after runtime type filtering. */
interface VideoNodeLike {
  type: string;
  video_id?: string;
  id?: string;
  title?: { toString(): string };
  author?: { name?: string };
  duration?: { seconds?: number };
  thumbnails?: { url: string; width: number }[];
  is_live?: boolean;
}

/**
 * Searches YouTube videos through the native-only Innertube session.
 *
 * Non-video result nodes are ignored, IDs/title/channel/duration are normalized, and the smallest
 * thumbnail at least 320px wide is selected to reduce device/network cost.
 */
export async function searchYouTube(query: string): Promise<YtVideo[]> {
  const yt = await youTubeSession();
  const res = await yt.search(query, { type: 'video' });
  const out: YtVideo[] = [];
  for (const node of res.results as unknown as VideoNodeLike[]) {
    if (node.type !== 'Video') continue;
    const id = node.video_id ?? node.id;
    if (!id) continue;
    const thumbs = [...(node.thumbnails ?? [])].sort((a, b) => a.width - b.width);
    out.push({
      id,
      title: node.title?.toString() ?? 'Untitled',
      channel: node.author?.name ?? '',
      duration: node.duration?.seconds ?? 0,
      thumbnail: (thumbs.find((t) => t.width >= 320) ?? thumbs[thumbs.length - 1])?.url ?? `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
      live: node.is_live,
    });
  }
  return out;
}

/**
 * Retrieves video title/channel/duration without downloading stream bytes.
 * Browser builds resolve `null`, and Android metadata errors are logged then also become `null` so
 * opening a link can still fall back to its ID/player.
 */
export async function youTubeDetails(id: string): Promise<YtVideo | null> {
  if (!canUseYouTubeApi()) return null;
  try {
    const yt = await youTubeSession();
    const info = await yt.getBasicInfo(id);
    return {
      id,
      title: info.basic_info.title ?? 'YouTube video',
      channel: info.basic_info.author ?? '',
      duration: info.basic_info.duration ?? 0,
      thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    };
  } catch (e) {
    console.warn('Could not read video details', e);
    return null;
  }
}
