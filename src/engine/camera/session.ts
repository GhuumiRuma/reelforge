/**
 * The live camera. It opens the camera and microphone, draws the picture and everything placed on it through the
 * compositor on every frame, and records that same canvas, so a take is exactly what the preview showed. The screen
 * talks to it through a few calls and callbacks and never touches a stream or a recorder itself.
 */
import { SUBJECT_SAMPLE_RATE, subjectMatte, subjectMatteKey } from '../background/background';
import type { SubjectMatte } from '../background/background';
import { Compositor } from '../rendering/gl';
import { TextCache } from '../rendering/scene';
import { textItem } from '../../lib/editor/defaults';
import { acquireWakeLock } from '../../lib/platform/device';
import { errorMessage } from '../../lib/shared/errors';
import { kindOf } from '../../lib/media';
import { TEXT_PRESETS } from '../../lib/editor/text';
import { clamp, uid } from '../../lib/shared/util';
import type { TextItem } from '../../types';
import { cameraConstraint, readCameraOptions } from './cameraOptions';
import type { CameraOption, CameraOptionKey } from './cameraOptions';
import { getEffect } from './effects/effects';
import { LiveError, unsupportedReason } from './errors';
import type { LiveEnvironment } from './errors';
import { overlayPlace, uniqueOverlays } from './rendering/overlay';
import type { LiveOverlay } from './rendering/overlay';
import { PaintedCache } from './rendering/painted';
import { MakeupFrames } from '../magicMirror/magicMirror';
import { buildLiveFrame, frameToSource } from './rendering/scene';
import type { LiveAssets, LiveBackdrop, LiveOverlayTex, LiveQuad, LiveTex } from './rendering/scene';
import { initialLiveState } from './state';
import type { LiveItem, LiveState, TextLive } from './state';
import { MIN_TAKE, pickRecorderMime, takeFile } from './takes';

export type Facing = 'user' | 'environment';

/** The size every take is recorded at, and the size the preview is drawn at before CSS scales it. */
export const OUTPUT_W = 720;
export const OUTPUT_H = 1280;

const FRAME_MS = 1000 / 30;
const VIDEO_BITRATE = 5_000_000;
const AUDIO_BITRATE = 128_000;
/** The longer side of a painted sticker, which is plenty for one that fills the picture. */
const STICKER_PX = 512;
/** Animated backdrops repaint every frame, so they are drawn smaller and stretched: they are soft anyway. */
const ANIMATED_BACKDROP = 0.75;
const FIRST_FRAME_MS = 8000;
const CAMERA_KEY = 'live-camera';
const MATTE_KEY = 'live-matte';
const MEDIA_KEY = 'live-bg-media';

export interface CutoutStatus {
  phase: 'off' | 'loading' | 'ready' | 'error';
  /** 0 to 1 while the cutout model downloads, otherwise null */
  progress: number | null;
  message?: string;
}

export interface RecordingInfo {
  /** `performance.now()` when the take began */
  startedAt: number;
  speed: number;
}

export interface TakeResult {
  file: File;
  speed: number;
  /** seconds really recorded */
  seconds: number;
}

export interface LiveCallbacks {
  /** Where each sticker and text landed, whenever any of them moves or changes size. */
  onQuads(quads: readonly LiveQuad[]): void;
  onRecording(info: RecordingInfo | null): void;
  onTake(take: TakeResult): void;
  onCutout(status: CutoutStatus): void;
  /** Something the person should hear about that is not an error screen. */
  onNotice(text: string): void;
  /** The camera stopped working after it had opened. */
  onFail(error: unknown): void;
}

interface Run {
  rec: MediaRecorder;
  track: MediaStreamTrack;
  chunks: BlobPart[];
  mime: string;
  speed: number;
  startedAt: number;
  stoppedAt: number;
  announced: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  done: Promise<void>;
  settle: () => void;
}

interface BackdropMedia {
  el: HTMLImageElement | HTMLVideoElement;
  url: string;
  version: number;
}

/** Asking for the microphone too can fail on a device that has a camera, and the camera alone still works. */
const MIC_TROUBLE = new Set(['NotFoundError', 'DevicesNotFoundError', 'NotReadableError', 'TrackStartError', 'OverconstrainedError']);

const errorName = (error: unknown) => (error as { name?: string } | null)?.name ?? '';

const cameraConstraints = (extra: MediaTrackConstraints = {}): MediaTrackConstraints & { resizeMode: ConstrainDOMString } => ({
  // Native feeds are usually landscape. Prefer a useful landscape mode and keep a smaller-mode
  // fallback as an advanced constraint, rather than forcing a portrait shape the lens must crop.
  width: { ideal: OUTPUT_H },
  height: { ideal: OUTPUT_W },
  // Let the compositor frame the native picture instead of cropping the lens feed to portrait first.
  resizeMode: { ideal: 'none' },
  frameRate: { ideal: 30 },
  advanced: [{ width: { min: OUTPUT_W }, height: { min: OUTPUT_W } }],
  ...extra,
});

/** A video that plays without being seen. It stays in the page because some phones only play attached videos. */
function hiddenVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.disablePictureInPicture = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  Object.assign(video.style, { position: 'absolute', width: '1px', height: '1px', opacity: '0', pointerEvents: 'none' });
  return video;
}

function waitForFrame(video: HTMLVideoElement, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const has = () => video.readyState >= 2 && video.videoWidth > 0;
    if (has()) return resolve();
    const finish = (error?: Error) => {
      clearTimeout(timer);
      video.removeEventListener('loadeddata', check);
      video.removeEventListener('playing', check);
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (has()) finish();
    };
    const timer = setTimeout(() => finish(new LiveError('busy', 'The camera did not send a picture.')), ms);
    video.addEventListener('loadeddata', check);
    video.addEventListener('playing', check);
  });
}

const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0');

export class LiveSession {
  /** What the picture is drawn on and what gets recorded. The screen sizes it with CSS. */
  readonly canvas: HTMLCanvasElement;
  facing: Facing = 'user';
  hasAudio = false;
  canFlip = false;

  private host: HTMLElement;
  private cb: LiveCallbacks;
  private comp: Compositor;
  private texts = new TextCache();
  private painted = new PaintedCache();
  private makeup = new MakeupFrames((error) => {
    console.error('MagicMirror camera render failed', error);
    this.cb.onNotice('MagicMirror could not render on this camera.');
  });
  private textItems = new Map<string, { key: string; item: TextItem }>();
  private state: LiveState = initialLiveState();
  private overlays: readonly LiveOverlay[] = [];
  private quads: readonly LiveQuad[] = [];
  private quadSig = '';
  private video: HTMLVideoElement | null = null;
  private videoTrack: MediaStreamTrack | null = null;
  private audioTrack: MediaStreamTrack | null = null;
  private camVersion = 0;
  private mime = '';
  private media: BackdropMedia | null = null;
  private mediaVersion = 0;
  private matte: SubjectMatte | null = null;
  private matteCtl: AbortController | null = null;
  private matteTimer: ReturnType<typeof setTimeout> | undefined;
  private matteFailed = false;
  private run: Run | null = null;
  private takes = 0;
  private raf = 0;
  private last = 0;
  private t0 = 0;
  private failures = 0;
  private opened = false;
  private disposed = false;
  private flipping = false;
  private hiddenStop = false;
  private wake: { release(): Promise<void> } | null = null;
  private probe: CanvasRenderingContext2D | null = null;

  /** Throws a `LiveError` when this device cannot run the camera at all, so the screen can say why. */
  constructor(host: HTMLElement, cb: LiveCallbacks) {
    this.host = host;
    this.cb = cb;
    const env: LiveEnvironment = {
      mediaDevices: typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function',
      secure: typeof window !== 'undefined' && window.isSecureContext,
      recorder: typeof MediaRecorder !== 'undefined',
      captureStream: typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function',
    };
    const reason = unsupportedReason(env);
    if (reason) throw new LiveError(reason, 'The camera is not available here.');

    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT_W;
    canvas.height = OUTPUT_H;
    canvas.className = 'cam-canvas';
    try {
      this.comp = new Compositor(canvas, { preserve: true });
    } catch (error) {
      throw new LiveError('webgl', errorMessage(error, 'WebGL is not available.'));
    }
    this.canvas = canvas;
    host.appendChild(canvas);
    this.mime = pickRecorderMime((type) => MediaRecorder.isTypeSupported(type));
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** Asks for the camera and microphone and starts drawing. Rejects with the browser's error when it cannot. */
  async open(facing: Facing = 'user'): Promise<void> {
    const { stream, audio } = await this.acquire(facing);
    const release = () => stream.getTracks().forEach((track) => track.stop());
    const track = stream.getVideoTracks()[0];
    if (this.disposed) return release();
    if (!track) {
      release();
      throw new LiveError('no-camera', 'The camera sent no video.');
    }
    await this.openWide(track);
    if (this.disposed) return release();
    const el = this.attach(track);
    try {
      await el.play().catch(() => {
        throw new LiveError('unknown', 'The camera picture could not start.');
      });
      await waitForFrame(el, FIRST_FRAME_MS);
    } catch (error) {
      release();
      el.remove();
      throw error;
    }
    if (this.disposed) {
      release();
      el.remove();
      return;
    }
    this.video = el;
    this.videoTrack = track;
    this.audioTrack = audio ? (stream.getAudioTracks()[0] ?? null) : null;
    this.hasAudio = this.audioTrack !== null;
    track.addEventListener('ended', this.trackEnded);
    this.facing = this.facingOf(track, facing);
    this.canFlip = (await this.cameraCount()) > 1;
    if (this.disposed) return;
    this.opened = true;
    this.t0 = this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
    void this.lockScreen();
    this.syncMatte();
  }

  /** Hands the session the latest switches. The next frame draws them. */
  setState(next: LiveState) {
    const prev = this.state;
    this.state = next;
    if (prev.items !== next.items) {
      const ids = new Set(next.items.map((item) => item.id));
      for (const id of this.textItems.keys()) if (!ids.has(id)) this.textItems.delete(id);
    }
    this.syncMatte();
  }

  /**
   * Hands the session the graphics to draw over the picture and under the stickers, in the same frame the preview and
   * the recording share. An overlay is repainted only when its painter is a new function, so keep the same list's
   * painters between changes. An id used twice keeps its first overlay.
   */
  setOverlays(list: readonly LiveOverlay[]) {
    this.overlays = uniqueOverlays(list);
  }

  /** Switches between the front and back camera. Resolves to the one now in use, or null if it could not switch. */
  async flip(): Promise<Facing | null> {
    const old = this.videoTrack;
    const oldEl = this.video;
    if (this.flipping || this.disposed || !old || !oldEl) return null;
    this.flipping = true;
    try {
      const settings = old.getSettings();
      const known = settings.facingMode === 'user' || settings.facingMode === 'environment';
      let pick: MediaTrackConstraints;
      if (known) {
        pick = { facingMode: { exact: settings.facingMode === 'user' ? 'environment' : 'user' } };
      } else {
        const other = await this.otherCamera(settings.deviceId);
        if (!other) {
          this.cb.onNotice('This device has only one camera.');
          return null;
        }
        pick = { deviceId: { exact: other } };
      }
      const stream = await this.openOther(cameraConstraints(pick));
      const track = stream.getVideoTracks()[0];
      if (!track) throw new LiveError('no-camera', 'The camera sent no video.');
      await this.openWide(track);
      if (this.disposed) {
        track.stop();
        return null;
      }
      // Show the new camera in its own element and swap once it has a picture, so the recording never goes dark.
      const el = this.attach(track);
      try {
        await el.play();
        await waitForFrame(el, FIRST_FRAME_MS);
      } catch (error) {
        track.stop();
        el.remove();
        throw error;
      }
      if (this.disposed) {
        track.stop();
        el.remove();
        return null;
      }
      old.removeEventListener('ended', this.trackEnded);
      old.stop();
      oldEl.srcObject = null;
      oldEl.remove();
      this.video = el;
      this.videoTrack = track;
      track.addEventListener('ended', this.trackEnded);
      this.facing = this.facingOf(track, this.facing === 'user' ? 'environment' : 'user');
      return this.facing;
    } catch (error) {
      if (this.videoTrack?.readyState === 'ended') this.cb.onFail(error);
      else this.cb.onNotice(errorName(error) === 'OverconstrainedError' || errorName(error) === 'NotFoundError' ? 'This device has only one camera.' : 'The other camera could not start.');
      return null;
    } finally {
      this.flipping = false;
    }
  }

  get canTorch(): boolean {
    const caps = this.videoTrack?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
    return caps?.torch === true;
  }

  /** Device-supported focus, exposure, white-balance and lens controls for the Camera options tray. */
  get cameraOptions(): CameraOption[] {
    return readCameraOptions(this.videoTrack);
  }

  /** Applies a validated browser camera option, leaving the picture alone if the device rejects it. */
  async setCameraOption(key: CameraOptionKey, value: number | string): Promise<boolean> {
    const track = this.videoTrack;
    const constraint = cameraConstraint(track, key, value);
    if (!track || !constraint) return false;
    try {
      await track.applyConstraints({ advanced: [constraint] });
      return true;
    } catch {
      this.cb.onNotice('That camera setting is not available right now.');
      return false;
    }
  }

  /** Switches the camera's light. Resolves to whether it is on afterwards. */
  async setTorch(on: boolean): Promise<boolean> {
    if (!this.videoTrack || !this.canTorch) return false;
    try {
      await this.videoTrack.applyConstraints({ advanced: [{ torch: on } as unknown as MediaTrackConstraintSet] });
      return on;
    } catch {
      this.cb.onNotice('The camera light could not be switched.');
      return !on;
    }
  }

  /** The most recent positions of the stickers and text, for working out what a touch landed on. */
  get placed(): readonly LiveQuad[] {
    return this.quads;
  }

  /**
   * The color of the camera's picture under a point on the screen, as `#rrggbb`. `nx` and `ny` run from 0 to 1 across
   * the picture. It averages a few pixels so one speck of noise does not pick the key.
   */
  sampleColor(nx: number, ny: number): string | null {
    const video = this.video;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return null;
    const { x, y } = frameToSource(
      nx * OUTPUT_W,
      ny * OUTPUT_H,
      OUTPUT_W,
      OUTPUT_H,
      video.videoWidth,
      video.videoHeight,
      this.state.mirror,
      this.state.camera.framing,
      this.state.camera.zoom,
    );
    const size = Math.max(1, Math.min(5, video.videoWidth, video.videoHeight));
    if (!this.probe) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 5;
      this.probe = canvas.getContext('2d', { willReadFrequently: true });
    }
    const ctx = this.probe;
    if (!ctx) return null;
    const sx = clamp(x - Math.floor(size / 2), 0, video.videoWidth - size);
    const sy = clamp(y - Math.floor(size / 2), 0, video.videoHeight - size);
    ctx.clearRect(0, 0, 5, 5);
    ctx.drawImage(video, sx, sy, size, size, 0, 0, size, size);
    const px = ctx.getImageData(0, 0, size, size).data;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < px.length; i += 4) {
      r += px[i];
      g += px[i + 1];
      b += px[i + 2];
    }
    const n = px.length / 4;
    return `#${hex(r / n)}${hex(g / n)}${hex(b / n)}`;
  }

  /**
   * Uses a photo or video from the device behind the cutout. Rejects when the file cannot be opened, and leaves
   * whatever was there before in place. `null` takes it away.
   */
  async setBackdropMedia(file: File | null): Promise<void> {
    if (!file) {
      this.dropMedia();
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const kind = kindOf(file.type, file.name);
      let el: HTMLImageElement | HTMLVideoElement;
      if (kind === 'video') {
        const video = hiddenVideo();
        video.loop = true;
        this.host.appendChild(video);
        try {
          await new Promise<void>((resolve, reject) => {
            video.onerror = () => reject(new Error('That video could not be opened.'));
            video.onloadeddata = () => resolve();
            video.src = url;
          });
          await video.play();
        } catch (error) {
          video.remove();
          throw error;
        }
        el = video;
      } else if (kind === 'image') {
        const image = new Image();
        image.src = url;
        await image.decode().catch(() => {
          throw new Error('That picture could not be opened.');
        });
        el = image;
      } else {
        throw new Error('Pick a photo or a video.');
      }
      if (this.disposed) {
        URL.revokeObjectURL(url);
        return;
      }
      this.dropMedia();
      this.media = { el, url, version: ++this.mediaVersion };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }

  /** Records until stopped unless the creator set a timer in seconds of finished video. */
  startTake(speed: number, stopAfter = 0): boolean {
    if (this.disposed || !this.opened) return false;
    if (this.run) {
      this.cb.onNotice('Still saving the last take. Try again in a second.');
      return false;
    }
    if (this.comp.lost) {
      this.cb.onNotice('The picture is not drawing right now. Try again in a moment.');
      return false;
    }
    let track: MediaStreamTrack | undefined;
    try {
      track = this.canvas.captureStream(30).getVideoTracks()[0];
      if (!track) throw new Error('There is no picture to record.');
      const tracks = [track];
      if (this.audioTrack?.readyState === 'live') tracks.push(this.audioTrack);
      const rec = this.recorderFor(new MediaStream(tracks));
      let settle!: () => void;
      const done = new Promise<void>((resolve) => {
        settle = resolve;
      });
      const run: Run = { rec, track, chunks: [], mime: this.mime, speed, startedAt: 0, stoppedAt: 0, announced: false, timer: undefined, done, settle };
      rec.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) run.chunks.push(event.data);
      };
      rec.onstop = () => this.finish(run);
      rec.onerror = () => void this.stopTake();
      rec.start(1000);
      run.startedAt = performance.now();
      if (stopAfter > 0) run.timer = setTimeout(() => void this.stopTake(), stopAfter * speed * 1000);
      this.run = run;
      this.cb.onRecording({ startedAt: run.startedAt, speed });
      return true;
    } catch (error) {
      track?.stop();
      console.warn('Recording did not start.', error);
      this.cb.onNotice("Recording didn't start. Try again.");
      return false;
    }
  }

  /** Ends the take in progress. Resolves once its file has been handed to `onTake`, or dropped for being too short. */
  stopTake(): Promise<void> {
    const run = this.run;
    if (!run) return Promise.resolve();
    if (!run.stoppedAt) {
      run.stoppedAt = performance.now();
      clearTimeout(run.timer);
      this.announceEnd(run);
      if (run.rec.state === 'inactive') {
        this.finish(run);
      } else {
        try {
          run.rec.stop();
        } catch {
          this.finish(run);
        }
      }
    }
    return run.done;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stopMatte(false);
    const run = this.run;
    if (run) {
      this.run = null;
      clearTimeout(run.timer);
      run.rec.ondataavailable = run.rec.onstop = run.rec.onerror = null;
      try {
        if (run.rec.state !== 'inactive') run.rec.stop();
      } catch {
        // already stopped
      }
      run.track.stop();
      run.settle();
    }
    this.dropMedia();
    this.videoTrack?.removeEventListener('ended', this.trackEnded);
    this.videoTrack?.stop();
    this.audioTrack?.stop();
    if (this.video) {
      this.video.srcObject = null;
      this.video.remove();
    }
    void this.wake?.release().catch(() => undefined);
    this.wake = null;
    this.comp.dispose();
    this.canvas.remove();
    this.texts.clear();
    this.painted.clear();
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async acquire(facing: Facing): Promise<{ stream: MediaStream; audio: boolean }> {
    const devices = navigator.mediaDevices;
    const video = cameraConstraints({ facingMode: { ideal: facing } });
    try {
      return { stream: await devices.getUserMedia({ video, audio: true }), audio: true };
    } catch (error) {
      if (!MIC_TROUBLE.has(errorName(error))) throw error;
      return { stream: await devices.getUserMedia({ video, audio: false }), audio: false };
    }
  }

  private async openOther(video: MediaTrackConstraints): Promise<MediaStream> {
    const devices = navigator.mediaDevices;
    try {
      return await devices.getUserMedia({ video, audio: false });
    } catch (error) {
      if (errorName(error) !== 'NotReadableError' && errorName(error) !== 'AbortError') throw error;
      // Some phones can only run one camera at a time, so let this one go and try again.
      this.videoTrack?.stop();
      return devices.getUserMedia({ video, audio: false });
    }
  }

  /** Phones sometimes reopen a front camera at a saved lens zoom; start each view at its widest supported setting. */
  private async openWide(track: MediaStreamTrack): Promise<void> {
    const zoom = this.cameraOptionsFor(track).find((option) => option.key === 'zoom');
    if (!zoom || zoom.kind !== 'range') return;
    const current = (track.getSettings() as MediaTrackSettings & { zoom?: number }).zoom;
    if (typeof current === 'number' && Number.isFinite(current) && Math.abs(current - zoom.min) < zoom.step / 2) return;
    try {
      const constraint: MediaTrackConstraintSet = {};
      Object.assign(constraint, { zoom: zoom.min });
      await track.applyConstraints({ advanced: [constraint] });
    } catch {
      this.cb.onNotice('The camera opened at its previous lens zoom. You can adjust it under Options.');
    }
  }

  private cameraOptionsFor(track: MediaStreamTrack | null): CameraOption[] {
    return readCameraOptions(track);
  }

  private attach(track: MediaStreamTrack): HTMLVideoElement {
    const el = hiddenVideo();
    el.srcObject = new MediaStream([track]);
    this.host.appendChild(el);
    return el;
  }

  private facingOf(track: MediaStreamTrack, fallback: Facing): Facing {
    const facing = track.getSettings().facingMode;
    return facing === 'user' || facing === 'environment' ? facing : fallback;
  }

  private async cameraCount(): Promise<number> {
    try {
      return (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput').length;
    } catch {
      return 0;
    }
  }

  private async otherCamera(current: string | undefined): Promise<string | null> {
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput' && device.deviceId);
    if (cameras.length < 2) return null;
    const at = cameras.findIndex((device) => device.deviceId === current);
    return cameras[(at + 1) % cameras.length].deviceId;
  }

  private trackEnded = () => {
    if (this.disposed) return;
    void this.stopTake();
    this.cb.onFail(new DOMException('The camera stopped sending a picture.', 'NotReadableError'));
  };

  private recorderFor(stream: MediaStream): MediaRecorder {
    const base: MediaRecorderOptions = this.mime ? { mimeType: this.mime } : {};
    let last: unknown;
    for (const options of [{ ...base, videoBitsPerSecond: VIDEO_BITRATE, audioBitsPerSecond: AUDIO_BITRATE }, base, {}]) {
      try {
        return new MediaRecorder(stream, options);
      } catch (error) {
        last = error;
      }
    }
    throw last;
  }

  private announceEnd(run: Run) {
    if (run.announced) return;
    run.announced = true;
    this.cb.onRecording(null);
  }

  private finish(run: Run) {
    if (this.run !== run) return;
    this.run = null;
    clearTimeout(run.timer);
    run.track.stop();
    run.stoppedAt ||= performance.now();
    this.announceEnd(run);
    const seconds = Math.max(0, run.stoppedAt - run.startedAt) / 1000;
    if (!this.disposed) {
      if (seconds < MIN_TAKE) this.cb.onNotice("That take was too short, so it wasn't kept.");
      else if (run.chunks.length === 0) this.cb.onNotice('Nothing was recorded. Try that take again.');
      else this.cb.onTake({ file: takeFile(run.chunks, run.rec.mimeType || run.mime, ++this.takes), speed: run.speed, seconds });
    }
    run.settle();
  }

  private onVisibility = () => {
    if (this.disposed) return;
    if (document.visibilityState === 'hidden') {
      this.wake = null;
      if (this.run) {
        this.hiddenStop = true;
        void this.stopTake();
      }
    } else {
      if (this.hiddenStop) {
        this.hiddenStop = false;
        this.cb.onNotice('Recording stopped when you left the camera. Your take was kept.');
      }
      void this.lockScreen();
    }
  };

  private async lockScreen() {
    if (this.wake) return;
    const lock = await acquireWakeLock();
    if (this.disposed) {
      void lock?.release().catch(() => undefined);
      return;
    }
    this.wake = lock;
  }

  // ---------------------------------------------------------------------------------------------------------------

  private syncMatte() {
    if (this.state.green.mode !== 'subject') {
      this.matteFailed = false;
      if (this.matteCtl) this.stopMatte(true);
    } else if (!this.matteCtl && !this.matteFailed && this.opened) {
      this.startMatte();
    }
  }

  /** Finds the person in the camera a few times a second. The result lags the picture a little. */
  private startMatte() {
    const ctl = new AbortController();
    this.matteCtl = ctl;
    const id = uid('live_');
    let sequence = 0;
    let announced = false;
    this.cb.onCutout({ phase: 'loading', progress: null });
    const step = async () => {
      if (ctl.signal.aborted || this.disposed) return;
      try {
        const video = this.video;
        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          const matte = await subjectMatte(subjectMatteKey(id, sequence++ / SUBJECT_SAMPLE_RATE), video, {
            signal: ctl.signal,
            onProgress: (status) => {
              if (!announced && !ctl.signal.aborted && status.phase === 'download') this.cb.onCutout({ phase: 'loading', progress: status.progress });
            },
          });
          if (ctl.signal.aborted) return;
          this.matte = matte;
          if (!announced) {
            announced = true;
            this.cb.onCutout({ phase: 'ready', progress: 1 });
          }
        }
        this.matteTimer = setTimeout(() => void step(), 1000 / SUBJECT_SAMPLE_RATE);
      } catch (error) {
        if (ctl.signal.aborted) return;
        this.matteCtl = null;
        this.matteFailed = true;
        this.matte = null;
        this.cb.onCutout({ phase: 'error', progress: null, message: errorMessage(error, 'The cutout stopped.') });
      }
    };
    void step();
  }

  private stopMatte(announce: boolean) {
    this.matteCtl?.abort();
    this.matteCtl = null;
    clearTimeout(this.matteTimer);
    this.matte = null;
    if (!this.disposed) this.comp.releaseTexture(MATTE_KEY);
    if (announce) this.cb.onCutout({ phase: 'off', progress: null });
  }

  private dropMedia() {
    const media = this.media;
    if (!media) return;
    this.media = null;
    if (media.el instanceof HTMLVideoElement) {
      media.el.pause();
      media.el.removeAttribute('src');
      media.el.load();
      media.el.remove();
    }
    URL.revokeObjectURL(media.url);
    if (!this.disposed) this.comp.releaseTexture(MEDIA_KEY);
  }

  // ---------------------------------------------------------------------------------------------------------------

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (now - this.last < FRAME_MS - 4) return;
    this.last = now;
    try {
      this.draw((now - this.t0) / 1000);
      this.failures = 0;
    } catch (error) {
      console.warn('The camera could not draw a frame.', error);
      if (++this.failures === 30) this.cb.onFail(error);
    }
  };

  private draw(t: number) {
    if (this.comp.lost) {
      if (this.run) {
        this.cb.onNotice('The picture stopped drawing, so the take was ended. Your take was kept.');
        void this.stopTake();
      }
      return;
    }
    const state = this.state;
    const video = this.video;
    const live = video && video.readyState >= 2 && video.videoWidth > 0 ? video : null;
    const cameraFrame = live && this.makeup.apply(CAMERA_KEY, { source: live, version: ++this.camVersion }, state.makeup);
    const matte = this.matte;
    const assets: LiveAssets = {
      camera: live && cameraFrame ? { ref: { key: CAMERA_KEY, ...cameraFrame }, w: live.videoWidth, h: live.videoHeight } : null,
      matte: state.green.mode === 'subject' && matte ? { key: MATTE_KEY, source: matte.source, version: matte.version } : null,
      look: getEffect('look', state.look)?.params,
      backdrop: this.backdropFor(state, t),
      frame: this.frameFor(state, t),
      overlays: this.overlayTextures(t),
      item: (item) => this.itemTexture(item, t),
    };
    const { spec, quads } = buildLiveFrame(state, assets, OUTPUT_W, OUTPUT_H);
    this.comp.render(spec);
    this.painted.sweep();
    this.makeup.sweep();
    this.texts.sweep();
    this.publish(quads);
  }

  private backdropFor(state: LiveState, t: number): LiveBackdrop | null {
    if (state.backdrop === 'none') return null;
    if (state.backdrop === 'media') {
      const media = this.media;
      if (!media) return null;
      const el = media.el;
      const playing = el instanceof HTMLVideoElement;
      const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
      const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
      if (!w || !h) return null;
      // A playing video has a new picture every frame; a photo keeps the version it was given.
      if (playing) media.version = ++this.mediaVersion;
      return { kind: 'tex', tex: { ref: { key: MEDIA_KEY, source: el, version: media.version }, w, h } };
    }
    const def = getEffect('backdrop', state.backdrop);
    if (!def) return null;
    if (def.blurred) return { kind: 'blur' };
    if (def.color) return { kind: 'color', color: def.color };
    if (!def.paint) return null;
    const scale = def.animated ? ANIMATED_BACKDROP : 1;
    const tex = this.painted.get(`backdrop:${def.id}`, def.paint, !!def.animated, Math.round(OUTPUT_W * scale), Math.round(OUTPUT_H * scale), t);
    return tex ? { kind: 'tex', tex } : null;
  }

  private frameFor(state: LiveState, t: number): LiveTex | null {
    if (state.frame === 'none') return null;
    const def = getEffect('frame', state.frame);
    return def ? this.painted.get(`frame:${def.id}`, def.paint, !!def.animated, OUTPUT_W, OUTPUT_H, t) : null;
  }

  private overlayTextures(t: number): LiveOverlayTex[] {
    const out: LiveOverlayTex[] = [];
    for (const overlay of this.overlays) {
      const place = overlayPlace(overlay.box, OUTPUT_W, OUTPUT_H);
      if (!place) continue;
      const tex = this.painted.get(`overlay:${overlay.id}`, overlay.paint, !!overlay.animated, place.w, place.h, t);
      if (tex) out.push({ tex, box: overlay.box });
    }
    return out;
  }

  private itemTexture(item: LiveItem, t: number): LiveTex | null {
    if (item.kind === 'text') return this.textTexture(item);
    const def = getEffect('sticker', item.effectId);
    if (!def) return null;
    const aspect = def.aspect && def.aspect > 0 ? def.aspect : 1;
    const w = aspect >= 1 ? STICKER_PX : Math.round(STICKER_PX * aspect);
    const h = aspect >= 1 ? Math.round(STICKER_PX / aspect) : STICKER_PX;
    return this.painted.get(`sticker:${def.id}`, def.paint, !!def.animated, w, h, t);
  }

  private textTexture(item: TextLive): LiveTex | null {
    if (!item.text.trim()) return null;
    const preset = TEXT_PRESETS.find((p) => p.id === item.presetId) ?? TEXT_PRESETS[0];
    const key = `${item.text}|${preset.id}|${item.scale}`;
    let entry = this.textItems.get(item.id);
    if (!entry || entry.key !== key) {
      const made = textItem(item.text, 0, 1, preset.style);
      made.id = item.id;
      made.transform = { ...made.transform, scale: item.scale };
      entry = { key, item: made };
      this.textItems.set(item.id, entry);
    }
    const { ref, w, h } = this.texts.get(entry.item, OUTPUT_W, OUTPUT_H, -1, null);
    return { ref, w, h };
  }

  private publish(quads: LiveQuad[]) {
    const sig = quads.map((q) => `${q.id}:${q.cx.toFixed(1)},${q.cy.toFixed(1)},${q.w.toFixed(1)},${q.h.toFixed(1)},${q.rot.toFixed(3)}`).join('|');
    if (sig === this.quadSig) return;
    this.quadSig = sig;
    this.quads = quads;
    this.cb.onQuads(quads);
  }
}
