import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { installBuiltins } from '../../engine/camera/effects/builtins';
import type { CameraOption, CameraOptionKey } from '../../engine/camera/cameraOptions';
import { classifyLiveError } from '../../engine/camera/errors';
import type { LiveProblem } from '../../engine/camera/errors';
import type { LiveOverlay } from '../../engine/camera/rendering/overlay';
import type { LiveQuad } from '../../engine/camera/rendering/scene';
import { LiveSession } from '../../engine/camera/session';
import type { CutoutStatus, Facing, RecordingInfo, TakeResult } from '../../engine/camera/session';
import type { LiveState } from '../../engine/camera/state';
import { toast } from '../../state/editor/store';

/** Where the stickers and text sit, held outside React state so a drag redraws only the selection box. */
export interface QuadStore {
  get(): readonly LiveQuad[];
  subscribe(listener: () => void): () => void;
}

interface WritableQuadStore extends QuadStore {
  set(next: readonly LiveQuad[]): void;
}

const NO_QUADS: readonly LiveQuad[] = [];
const NO_OVERLAYS: readonly LiveOverlay[] = [];
const NO_CUTOUT: CutoutStatus = { phase: 'off', progress: null };
const NO_OPTIONS: readonly CameraOption[] = [];

function createQuadStore(): WritableQuadStore {
  let quads = NO_QUADS;
  const listeners = new Set<() => void>();
  return {
    get: () => quads,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next) {
      quads = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

export interface LiveCamera {
  session: LiveSession | null;
  /** the camera is open and drawing */
  ready: boolean;
  problem: LiveProblem | null;
  facing: Facing;
  canFlip: boolean;
  canTorch: boolean;
  torch: boolean;
  cameraOptions: readonly CameraOption[];
  cutout: CutoutStatus;
  recording: RecordingInfo | null;
  quads: QuadStore;
  retry(): void;
  flip(): Promise<Facing | null>;
  toggleTorch(): Promise<void>;
  setCameraOption(key: CameraOptionKey, value: number | string): Promise<boolean>;
}

/**
 * Owns the `LiveSession` for as long as the camera screen is open: it opens the camera inside `hostRef`, passes the
 * latest switches and graphics to it, and turns what it reports into state the screen can render.
 */
export function useLiveSession(
  hostRef: RefObject<HTMLElement | null>,
  state: LiveState,
  onTake: (take: TakeResult) => void,
  overlays: readonly LiveOverlay[] = NO_OVERLAYS,
): LiveCamera {
  const [quads] = useState(() => {
    // The trays list whatever is registered, so the built-in effects must be there before the first one renders.
    installBuiltins();
    return createQuadStore();
  });
  const [session, setSession] = useState<LiveSession | null>(null);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<LiveProblem | null>(null);
  const [facing, setFacing] = useState<Facing>('user');
  const [canFlip, setCanFlip] = useState(false);
  const [canTorch, setCanTorch] = useState(false);
  const [torch, setTorch] = useState(false);
  const [cameraOptions, setCameraOptions] = useState<readonly CameraOption[]>(NO_OPTIONS);
  const [cutout, setCutout] = useState<CutoutStatus>(NO_CUTOUT);
  const [recording, setRecording] = useState<RecordingInfo | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Declared before the effect that opens the camera, so it has the first state and take handler to hand over.
  const latest = useRef({ state, onTake, overlays });
  useEffect(() => {
    latest.current = { state, onTake, overlays };
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let alive = true;
    let live: LiveSession;
    try {
      live = new LiveSession(host, {
        onQuads: (next) => quads.set(next),
        onRecording: (info) => {
          if (alive) setRecording(info);
        },
        onTake: (take) => latest.current.onTake(take),
        onCutout: (status) => {
          if (alive) setCutout(status);
        },
        onNotice: (text) => toast(text),
        onFail: (error) => {
          if (!alive) return;
          setProblem(classifyLiveError(error));
          setReady(false);
        },
      });
    } catch (error) {
      setProblem(classifyLiveError(error));
      return;
    }
    live.setState(latest.current.state);
    live.setOverlays(latest.current.overlays);
    setSession(live);
    live.open('user').then(
      () => {
        if (!alive) return;
        setFacing(live.facing);
        setCanFlip(live.canFlip);
        setCanTorch(live.canTorch);
        setTorch(false);
        setCameraOptions(live.cameraOptions);
        if (!live.hasAudio) toast('No microphone was found, so takes will have no sound.');
        setReady(true);
      },
      (error: unknown) => {
        if (!alive) return;
        live.dispose();
        setSession(null);
        setProblem(classifyLiveError(error));
      },
    );
    return () => {
      alive = false;
      live.dispose();
      setSession(null);
      setReady(false);
      setRecording(null);
      setCutout(NO_CUTOUT);
      setCameraOptions(NO_OPTIONS);
      quads.set(NO_QUADS);
    };
  }, [attempt, hostRef, quads]);

  useEffect(() => {
    session?.setState(state);
  }, [session, state]);

  useEffect(() => {
    session?.setOverlays(overlays);
  }, [session, overlays]);

  const retry = useCallback(() => {
    setProblem(null);
    setReady(false);
    setAttempt((n) => n + 1);
  }, []);

  const flip = useCallback(async () => {
    if (!session) return null;
    const next = await session.flip();
    if (next) {
      setFacing(next);
      setCanTorch(session.canTorch);
      setTorch(false);
      setCameraOptions(session.cameraOptions);
    }
    return next;
  }, [session]);

  const toggleTorch = useCallback(async () => {
    if (!session) return;
    setTorch(await session.setTorch(!torch));
  }, [session, torch]);

  const setCameraOption = useCallback(
    async (key: CameraOptionKey, value: number | string) => {
      if (!session) return false;
      const applied = await session.setCameraOption(key, value);
      if (applied) setCameraOptions(session.cameraOptions);
      return applied;
    },
    [session],
  );

  return { session, ready, problem, facing, canFlip, canTorch, torch, cameraOptions, cutout, recording, quads, retry, flip, toggleTorch, setCameraOption };
}
