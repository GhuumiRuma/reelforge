/**
 * YouTube search and download for the Android app, and for an app that hosts ReelForge and brings its
 * own networking (see hostNetwork.ts). Browsers block these requests (CORS), so in a browser only
 * watching through YouTube's own player is available.
 *
 * YouTube changes how it serves video from time to time, which can break downloading until the
 * client list below or the youtubei.js dependency is updated. yt-dlp's player clients are a good
 * guide to which clients still work.
 */
import type { Types } from 'youtubei.js/agnostic';
import { hasHostNetwork } from './hostNetwork';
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

type Yt = import('youtubei.js/agnostic').Innertube;
type FormatT = import('youtubei.js/agnostic').Misc.Format;

/** Shared lazy Innertube session; reset after initialization failure so the next action can retry. */
let ytp: Promise<Yt> | null = null;

/**
 * Creates or returns the Android-only YouTube client.
 *
 * `youtubei.js` supplies page/session state and format deciphering, while `anyFetch` performs
 * requests through Capacitor. Player-evaluation code is redirected to the sandbox iframe. A
 * failed session is not cached, and browser callers receive an explicit unsupported error.
 */
function innertube(): Promise<Yt> {
  if (!canUseYouTubeApi()) return Promise.reject(new YouTubeError('Searching and downloading from YouTube works in the Android app.'));
  ytp ??= (async () => {
    const { Innertube, Platform } = await import('youtubei.js/web');
    Platform.shim.eval = (data, env) =>
      sandboxEval(
        `${data.output}\nreturn process(${JSON.stringify(env.n ?? '')}, ${JSON.stringify(env.sp ?? '')}, ${JSON.stringify(env.sig ?? '')});`,
      );
    // The session comes from YouTube: with a visitor ID made up on the phone, YouTube answers most
    // videos with "Sign in to confirm you're not a bot". When YouTube can't be reached, the next search
    // or download asks again instead of keeping a made-up one.
    try {
      return await Innertube.create({ fetch: anyFetch, retrieve_player: true, generate_session_locally: false, fail_fast: true });
    } catch (e) {
      console.warn('Could not start a YouTube session', e);
      throw new YouTubeError('Couldn’t reach YouTube. Check your connection and try again.');
    }
  })();
  ytp.catch(() => (ytp = null));
  return ytp;
}

// ---------------------------------------------------------------------------
// Running YouTube's player code

/** Hidden sandbox used only for evaluating YouTube's returned player signatures. */
let frame: HTMLIFrameElement | null = null;
/** First-load promise that serializes creation of the signature sandbox. */
let frameReady: Promise<HTMLIFrameElement> | null = null;
/** Per-message identifier preventing unrelated iframe messages from satisfying a request. */
let seq = 0;

/**
 * Runs YouTube's signature code in a sandboxed frame with no access to the app's storage or
 * pages, and returns what it returns.
 */
function sandboxEval(code: string): Promise<Record<string, unknown>> {
  frameReady ??= new Promise((resolve) => {
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;';
    frame.srcdoc =
      '<script>addEventListener("message",function(e){var d=e.data,r;try{r={id:d.id,ok:true,value:new Function(d.code)()}}catch(x){r={id:d.id,ok:false,error:String(x)}}parent.postMessage(r,"*")});</script>';
    frame.addEventListener('load', () => resolve(frame!), { once: true });
    document.body.appendChild(frame);
  });
  return frameReady.then(
    (f) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => {
          window.removeEventListener('message', onMsg);
          reject(new YouTubeError('YouTube’s player code took too long.'));
        }, 15_000);
        const onMsg = (e: MessageEvent) => {
          if (e.source !== f.contentWindow || e.data?.id !== id) return;
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          if (e.data.ok && e.data.value && typeof e.data.value === 'object') resolve(e.data.value);
          else reject(new YouTubeError(`YouTube’s player code failed: ${e.data.error ?? 'no result'}`));
        };
        window.addEventListener('message', onMsg);
        f.contentWindow?.postMessage({ id, code }, '*');
      }),
  );
}

// ---------------------------------------------------------------------------
// Search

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
  const yt = await innertube();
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

// ---------------------------------------------------------------------------
// Download

/**
 * Clients tried in order. VISIONOS gets links that download to the end without a proof-of-origin
 * token, but not for videos made for kids, which the YouTube Kids client gets. IOS and MWEB finish
 * only some videos; for the rest YouTube sends the start and then refuses.
 */
/** Compatibility client order used until one can resolve and finish the requested stream. */
const CLIENTS: Types.InnerTubeClient[] = ['VISIONOS', 'YTKIDS', 'IOS', 'MWEB'];
/** Byte range size for mobile-friendly progress and retry boundaries. */
const CHUNK = 8 * 1024 * 1024;
/** Prefix/suffix size used to detect clients that expose only an initial non-downloadable fragment. */
const PROBE = 1024;

/** Requested output kind, quality ceiling, cancellation, and progress reporting. */
export interface DownloadOptions {
  kind: 'video' | 'audio';
  /** largest picture height to download */
  maxHeight: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number, label: string) => void;
}

/** Download result, with separate picture/sound blobs when an adaptive stream pair was selected. */
export interface Downloaded {
  /** a picture-only file, a sound-only file, or one file with both */
  video: Blob | null;
  audio: Blob | null;
  title: string;
  channel: string;
  duration: number;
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

/** Formats chosen for a download and whether the returned video is already muxed with sound. */
interface Pick {
  video: FormatT | null;
  audio: FormatT | null;
  /** the picture file already has sound */
  muxed: boolean;
}

/**
 * Selects the most compatible streams for the requested output.
 *
 * Audio output prefers an adaptive M4A stream. Video output prefers AVC/H.264 MP4 plus M4A and
 * falls back to a muxed MP4 when a separate pair cannot be completed.
 */
function pickFormats(adaptive: FormatT[], muxed: FormatT[], o: DownloadOptions): Pick | null {
  const audios = adaptive
    .filter((f) => f.has_audio && !f.has_video)
    .sort((a, b) => Number(b.mime_type.startsWith('audio/mp4')) - Number(a.mime_type.startsWith('audio/mp4')) || b.bitrate - a.bitrate);
  const audio = audios[0] ?? null;
  if (o.kind === 'audio') {
    if (audio) return { video: null, audio, muxed: false };
    const m = muxed.find((f) => f.mime_type.startsWith('video/mp4'));
    return m ? { video: m, audio: null, muxed: true } : null;
  }
  const videos = adaptive
    .filter((f) => f.has_video && !f.has_audio && f.mime_type.startsWith('video/mp4') && /avc1/.test(f.mime_type))
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || b.bitrate - a.bitrate);
  const video = videos.find((f) => (f.height ?? 0) <= o.maxHeight) ?? videos[videos.length - 1];
  if (video && audio && audio.mime_type.startsWith('audio/mp4')) return { video, audio, muxed: false };
  const m = muxed.filter((f) => f.mime_type.startsWith('video/mp4')).sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
  return m ? { video: m, audio: null, muxed: true } : null;
}

/** Segment-index byte ranges, present only on adaptive (fragmented) formats. */
const ranges = (f: FormatT) => (f.init_range && f.index_range ? { init: f.init_range, index: f.index_range } : {});

/**
 * Why a stream won't download, or null when it will. YouTube can send the first bytes of a stream it
 * won't let you finish, so the end is checked too.
 */
async function refusal(url: string, length: number | undefined, signal?: AbortSignal): Promise<YouTubeError | null> {
  const ranges = length && length > PROBE * 2 ? [`0-${PROBE - 1}`, `${length - PROBE}-${length - 1}`] : [`0-${PROBE - 1}`];
  for (const range of ranges) {
    let res: Response;
    try {
      res = await anyFetch(`${url}&range=${range}`, { signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      return new YouTubeError('YouTube refused the download (no connection).');
    }
    if (!res.ok) return new YouTubeError(`YouTube refused the download (${res.status}).`);
    if (!(await res.arrayBuffer()).byteLength) return new YouTubeError('YouTube sent an empty file.');
  }
  return null;
}

/**
 * Downloads one deciphered stream in retryable byte ranges.
 *
 * Network failures are retried per range; cancellation and a server refusal are propagated.
 * The blob remains on the device and receives a stripped MIME type suitable for import/probing.
 */
async function fetchStream(
  url: string,
  total: number | undefined,
  mime: string,
  o: DownloadOptions,
  step: (got: number) => void,
  from = 0,
): Promise<Blob> {
  const parts: Blob[] = [];
  let got = from;
  for (;;) {
    if (o.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const end = total ? Math.min(total, got + CHUNK) - 1 : got + CHUNK - 1;
    let res: Response | null = null;
    for (let attempt = 0; attempt < 3 && !res?.ok; attempt++) {
      try {
        res = await anyFetch(`${url}&range=${got}-${end}`, { signal: o.signal });
      } catch (e) {
        if (o.signal?.aborted) throw e;
        res = null;
      }
    }
    if (!res?.ok) throw new YouTubeError(`YouTube refused the download (${res?.status ?? 'no connection'}).`);
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) break;
    parts.push(new Blob([buf]));
    got += buf.byteLength;
    step(got - from);
    if (total ? got >= total : buf.byteLength < CHUNK) break;
  }
  if (got === from) throw new YouTubeError('YouTube sent an empty file.');
  return new Blob(parts, { type: mime.split(';')[0] });
}

/**
 * Downloads a YouTube video (or only its sound) using the first client that can finish.
 *
 * Client/session playability, format selection, URL deciphering, prefix/suffix refusal probes,
 * and byte-range download each happen on the Android network adapter. Adaptive picture/sound may
 * be returned separately for the caller to mux; errors preserve the most useful bot-check,
 * download refusal, or playability reason. Cancellation propagates without trying later clients.
 */
async function prepareYouTube<T>(
  id: string,
  o: DownloadOptions,
  finish: (prepared: PreparedYouTubeDownload, label: string) => Promise<T>,
): Promise<T> {
  const yt = await innertube();
  // Why it failed, most useful first: YouTube's bot check, then the first client that offered the video
  // but couldn't download it, then the first reason a client gave for not playing it. (A client that
  // can't play a kind of video, like YouTube Kids for most videos, says little about the video.)
  let botCheck = false;
  let failed: YouTubeError | null = null;
  let reason: string | undefined;
  const notPlayable = (why: string | undefined) => {
    if (why && /not a bot/i.test(why)) botCheck = true;
    else reason ??= why;
  };
  for (const client of CLIENTS) {
    if (o.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    try {
      const info = await yt.getBasicInfo(id, { client });
      const status = info.playability_status?.status;
      if (status && status !== 'OK') {
        notPlayable(info.playability_status?.reason);
        if (status === 'LOGIN_REQUIRED' || status === 'UNPLAYABLE' || status === 'ERROR') continue;
      }
      const sd = info.streaming_data;
      if (!sd) continue;
      const pick = pickFormats(sd.adaptive_formats ?? [], sd.formats ?? [], o);
      if (!pick) continue;
      const player = yt.session.player;
      const vUrl = pick.video ? await pick.video.decipher(player) : null;
      const aUrl = pick.audio ? await pick.audio.decipher(player) : null;
      if (!vUrl && !aUrl) continue;
      const refused =
        (vUrl ? await refusal(vUrl, pick.video?.content_length, o.signal) : null) ??
        (aUrl ? await refusal(aUrl, pick.audio?.content_length, o.signal) : null);
      if (refused) {
        failed ??= refused;
        continue;
      }

      const label = o.kind === 'audio' ? 'Downloading sound' : `Downloading ${pick.video?.quality_label ?? 'video'}`;
      return await finish(
        {
          video:
            vUrl && pick.video
              ? { url: vUrl, mime: pick.video.mime_type.split(';')[0], bytes: pick.video.content_length, ...ranges(pick.video) }
              : null,
          audio:
            aUrl && pick.audio
              ? { url: aUrl, mime: pick.audio.mime_type.split(';')[0], bytes: pick.audio.content_length, ...ranges(pick.audio) }
              : null,
          title: info.basic_info.title ?? 'YouTube video',
          channel: info.basic_info.author ?? '',
          duration: info.basic_info.duration ?? 0,
        },
        label,
      );
    } catch (e) {
      if (o.signal?.aborted || (e as Error)?.name === 'AbortError') throw e;
      console.warn(`YouTube client ${client} failed`, e);
      // youtubei.js throws, rather than returns, when YouTube says the video can't be played at all.
      const said = (e as { info?: { status?: string; reason?: string } })?.info;
      if (said?.status === 'ERROR') notPlayable(said.reason);
      else if (e instanceof YouTubeError) failed ??= e;
    }
  }
  if (botCheck)
    throw new YouTubeError(
      isNative()
        ? 'YouTube thinks this phone might be a bot. Wait a few minutes and try again, or switch between Wi-Fi and mobile data.'
        : 'YouTube thinks this computer might be a bot. Wait a few minutes and try again, or try another network.',
    );
  throw (
    failed ??
    new YouTubeError(reason || 'Couldn’t download this video from YouTube. It may be private, age-restricted, or YouTube changed something.')
  );
}

/**
 * Resolves and probes a downloadable YouTube stream without transferring the file.
 *
 * Android uses the returned signed URL with DownloadManager. The same client fallback and refusal
 * probes as foreground downloads run before control leaves the WebView.
 */
export function prepareYouTubeDownload(id: string, o: DownloadOptions): Promise<PreparedYouTubeDownload> {
  return prepareYouTube(id, o, async (prepared) => prepared);
}

/**
 * Downloads a YouTube video in the WebView, retaining the existing testable transfer implementation.
 */
export function downloadYouTube(id: string, o: DownloadOptions): Promise<Downloaded> {
  return prepareYouTube(id, o, async (prepared, label) => {
    const vLen = prepared.video?.bytes;
    const aLen = prepared.audio?.bytes;
    const total = (vLen ?? 0) + (aLen ?? 0);
    let base = 0;
    const step = (got: number) => o.onProgress?.(total ? Math.min(1, (base + got) / total) : 0, label);
    const video = prepared.video
      ? await fetchStream(prepared.video.url, prepared.video.bytes, prepared.video.mime, o, step)
      : null;
    base += vLen ?? 0;
    const audio = prepared.audio
      ? await fetchStream(prepared.audio.url, prepared.audio.bytes, prepared.audio.mime, o, step)
      : null;
    return {
      video,
      audio,
      title: prepared.title,
      channel: prepared.channel,
      duration: prepared.duration,
    };
  });
}

/**
 * Retrieves video title/channel/duration without downloading stream bytes.
 * Browser builds resolve `null`, and Android metadata errors are logged then also become `null` so
 * opening a link can still fall back to its ID/player.
 */
export async function youTubeDetails(id: string): Promise<YtVideo | null> {
  if (!canUseYouTubeApi()) return null;
  try {
    const yt = await innertube();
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

// ---------------------------------------------------------------------------
// Downloading only a section

/** One media segment of a fragmented MP4, located by absolute byte offset. */
export interface SidxSegment {
  offset: number;
  size: number;
  /** seconds from the start of the stream */
  time: number;
  duration: number;
}

/**
 * Reads a fragmented MP4's `sidx` box. `anchor` is the absolute byte just past the box; segment
 * offsets in the box are relative to it.
 */
export function parseSidx(buffer: ArrayBuffer, anchor: number): SidxSegment[] {
  const view = new DataView(buffer);
  const bad = () => new YouTubeError('This stream can’t be downloaded in sections.');
  if (view.byteLength < 32 || view.getUint32(4) !== 0x73696478) throw bad();
  const version = view.getUint8(8);
  const timescale = view.getUint32(16);
  if (!timescale) throw bad();
  let at = 20;
  let time: number;
  let offset: number;
  if (version === 0) {
    time = view.getUint32(at);
    offset = anchor + view.getUint32(at + 4);
    at += 8;
  } else {
    time = Number(view.getBigUint64(at));
    offset = anchor + Number(view.getBigUint64(at + 8));
    at += 16;
  }
  const count = view.getUint16(at + 2);
  at += 4;
  if (at + count * 12 > view.byteLength) throw bad();
  const segments: SidxSegment[] = [];
  for (let i = 0; i < count; i++, at += 12) {
    const word = view.getUint32(at);
    if (word >>> 31) throw bad();
    const size = word & 0x7fffffff;
    const length = view.getUint32(at + 4);
    segments.push({ offset, size, time: time / timescale, duration: length / timescale });
    offset += size;
    time += length;
  }
  return segments;
}

/** Segments that overlap [start, end], or null when none do or they are not contiguous. */
export function sectionSegments(segments: SidxSegment[], start: number, end: number): SidxSegment[] | null {
  const hit = segments.filter((seg) => seg.time + seg.duration > start && seg.time < end);
  if (!hit.length) return null;
  for (let i = 1; i < hit.length; i++) if (hit[i]!.offset !== hit[i - 1]!.offset + hit[i - 1]!.size) return null;
  return hit;
}

/** The picture and/or sound of one section, as playable fragmented MP4 files that begin at `origin`. */
export interface DownloadedSection extends Downloaded {
  /** Source time, in seconds, at which the downloaded files begin. */
  origin: number;
}

/**
 * Downloads only the segments of a YouTube video that cover `start`–`end`. Fragmented MP4 streams
 * carry an index of their segments, so the rest of the file is never requested. Throws a
 * YouTubeError when the chosen streams have no index; callers then fall back to a full download.
 */
export function downloadYouTubeSection(id: string, o: DownloadOptions, start: number, end: number): Promise<DownloadedSection> {
  return prepareYouTube(id, o, async (prepared, label) => {
    const streams = [prepared.video, prepared.audio];
    const plans: ({ stream: PreparedYouTubeStream; init: Blob; hit: SidxSegment[] } | null)[] = [];
    for (const stream of streams) {
      if (!stream) {
        plans.push(null);
        continue;
      }
      if (!stream.init || !stream.index) throw new YouTubeError('This stream can’t be downloaded in sections.');
      const index = await fetchStream(stream.url, stream.index.end + 1, stream.mime, o, () => undefined, stream.index.start);
      const hit = sectionSegments(parseSidx(await index.arrayBuffer(), stream.index.end + 1), start, end);
      if (!hit) throw new YouTubeError('This stream can’t be downloaded in sections.');
      const init = await fetchStream(stream.url, stream.init.end + 1, stream.mime, o, () => undefined, stream.init.start);
      plans.push({ stream, init, hit });
    }
    const spans = plans.map((plan) => (plan ? plan.hit.reduce((total, seg) => total + seg.size, 0) : 0));
    const total = spans[0]! + spans[1]!;
    let base = 0;
    const fetched: (Blob | null)[] = [];
    for (let i = 0; i < plans.length; i++) {
      const plan = plans[i];
      if (!plan) {
        fetched.push(null);
        continue;
      }
      const from = plan.hit[0]!.offset;
      const media = await fetchStream(plan.stream.url, from + spans[i]!, plan.stream.mime, o, (got) => o.onProgress?.(total ? Math.min(1, (base + got) / total) : 0, label), from);
      base += spans[i]!;
      fetched.push(new Blob([plan.init, media], { type: plan.stream.mime }));
    }
    const origin = Math.min(...plans.filter((plan) => plan).map((plan) => plan!.hit[0]!.time));
    return { video: fetched[0] ?? null, audio: fetched[1] ?? null, title: prepared.title, channel: prepared.channel, duration: prepared.duration, origin };
  });
}
