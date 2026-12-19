import { Check, Flashlight, FlashlightOff, FlipHorizontal2, Frame, Gauge, Layers, SlidersHorizontal, Sparkles, Sticker, SwitchCamera, Timer, Type, Undo2, VideoOff, WandSparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { TakeResult } from '../../engine/camera/session';
import { MAX_ITEMS, initialLiveState, liveReducer, pictureOf, pictureOnly } from '../../engine/camera/state';
import type { LiveItem } from '../../engine/camera/state';
import { DEFAULT_PREFS, cleanPrefs, formatSpeed, takeSpeeds } from '../../engine/camera/takes';
import type { CameraPrefs, Take } from '../../engine/camera/takes';
import { afterClosing, useBack } from '../../lib/navigation/back';
import { pickFiles } from '../../lib/platform/device';
import { errorMessage } from '../../lib/shared/errors';
import { plural } from '../../lib/shared/format';
import { haptic } from '../../lib/platform/haptics';
import { goHome } from '../../lib/navigation/route';
import { uid } from '../../lib/shared/util';
import { toast } from '../../state/editor/store';
import { startProject } from '../editor/actions';
import { RailButton, Readout, RecordButton, TabButton, TakeBar, TRAY_ID } from './controls/Controls';
import type { RecordState } from './controls/Controls';
import { FramesTray, LooksTray, StickersTray } from './effects/EffectTrays';
import { GreenTray } from './effects/GreenTray';
import type { CameraKit } from './kit';
import { OptionsTray } from './controls/OptionsTray';
import { Stage } from './controls/Stage';
import { EMPTY_DRAFT, TextTray } from './effects/TextTray';
import type { TextDraft } from './effects/TextTray';
import { SpeedTray, TimerTray } from './controls/TimerTray';
import { useLiveSession } from './useLiveSession';
import { Progress, loadPrefs, savePrefs } from '../shared/common';
import { confirmDialog } from '../shared/dialog';
import { MagicMirror } from '../MagicMirror';

type TrayId = 'looks' | 'makeup' | 'green' | 'stickers' | 'text' | 'frames' | 'timer' | 'speed' | 'options';

const TABS: { id: TrayId; label: string; icon: ReactNode }[] = [
  { id: 'looks', label: 'Looks', icon: <WandSparkles size={22} aria-hidden /> },
  { id: 'makeup', label: 'MagicMirror', icon: <Sparkles size={22} aria-hidden /> },
  { id: 'green', label: 'Green screen', icon: <Layers size={22} aria-hidden /> },
  { id: 'stickers', label: 'Stickers', icon: <Sticker size={22} aria-hidden /> },
  { id: 'text', label: 'Text', icon: <Type size={22} aria-hidden /> },
  { id: 'frames', label: 'Frames', icon: <Frame size={22} aria-hidden /> },
];

const PREFS_KEY = 'rf-camera';

/**
 * The camera: record in takes with effects live on the picture, then carry the takes into a new project. With a `kit`,
 * another screen uses it instead: the takes go to the kit and the screen goes back to it.
 */
export function Camera({ kit }: { kit?: CameraKit }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, dispatch] = useReducer(liveReducer, true, initialLiveState);
  const [takes, setTakes] = useState<Take[]>([]);
  // The take list is read by handlers that may run before React has rendered the last take in.
  const takesRef = useRef<Take[]>([]);
  const [prefs, setPrefs] = useState<CameraPrefs>(() => cleanPrefs(loadPrefs(PREFS_KEY, DEFAULT_PREFS)));
  const [speed, setSpeed] = useState(1);
  const [tab, setTab] = useState<TrayId | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<TextDraft>(EMPTY_DRAFT);
  const [typing, setTyping] = useState(false);
  const [counting, setCounting] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [mediaName, setMediaName] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [starting, setStarting] = useState(false);

  const commit = useCallback((next: Take[]) => {
    takesRef.current = next;
    setTakes(next);
  }, []);

  const onTake = (take: TakeResult) => {
    if (kit) kit.onTake(take);
    else commit([...takesRef.current, { id: uid('take_'), ...take }]);
  };

  // Picking the key color needs the camera's own picture: keyed, the cloth is the part that is gone. The effects come
  // back with the tap, and picking is not offered while filming, so none of this reaches a take. A kit's graphics step
  // aside the same way.
  const shown = useMemo(() => (picking ? pictureOnly(state) : state), [picking, state]);
  const camera = useLiveSession(host, shown, onTake, picking ? undefined : kit?.overlays);
  const { session, ready, problem, recording, cutout } = camera;

  const selected = state.items.find((item) => item.id === selectedId) ?? null;
  const editing = tab === 'text' && selected?.kind === 'text' ? selected : null;
  const busy = recording !== null || counting !== null;
  const bigTray = tab !== null && tab !== 'speed' && tab !== 'timer';
  const KitTop = kit?.Top;
  const KitStrip = kit?.Strip;

  // Text that was emptied and then put away has nothing to show, so it goes rather than lingering as an invisible box.
  useEffect(() => {
    for (const item of state.items) {
      if (item.kind === 'text' && item.id !== selectedId && !item.text.trim()) dispatch({ type: 'remove', id: item.id });
    }
  }, [state.items, selectedId]);

  // The keyboard can only be up while the text tray is.
  useEffect(() => {
    if (tab !== 'text') setTyping(false);
  }, [tab]);

  useEffect(() => {
    if (cutout.phase !== 'error') return;
    toast("Auto cutout couldn't start. Check your connection and try again, or hang a green cloth and use Green screen.", 'error');
    dispatch({ type: 'green', patch: { mode: 'off' } });
  }, [cutout]);

  // A kit can ask for a look. Each new request replaces the picture once, and the person can change it afterwards.
  const kitLook = kit?.look;
  useEffect(() => {
    if (kitLook) dispatch({ type: 'preset', value: kitLook.picture });
  }, [kitLook]);

  // And it hears what the picture is, so it can keep it as a look.
  const onPicture = kit?.onPicture;
  useEffect(() => {
    onPicture?.(pictureOf(state));
  }, [onPicture, state.look, state.lookAmount, state.makeup, state.green, state.backdrop, state.frame, state.camera]);

  const beginTake = () => {
    if (!session?.startTake(speed, prefs.stopAfter)) return;
    kit?.onBegin?.();
    haptic('medium');
    // Speed and timer belong to the next take, so they stay out of the way while this one runs.
    setTab((current) => (current === 'speed' || current === 'timer' ? null : current));
  };

  useEffect(() => {
    if (counting === null) return;
    if (counting === 0) {
      setCounting(null);
      beginTake();
      return;
    }
    const id = setTimeout(() => {
      haptic('light');
      setCounting(counting - 1);
    }, 1000);
    return () => clearTimeout(id);
  }, [counting]);

  const changePrefs = (patch: Partial<CameraPrefs>) => {
    const next = cleanPrefs({ ...prefs, ...patch });
    setPrefs(next);
    savePrefs(PREFS_KEY, next);
  };

  const openTab = (id: TrayId) => setTab((current) => (current === id ? null : id));

  const addItem = (item: LiveItem): boolean => {
    if (state.items.length >= MAX_ITEMS) {
      toast(`You can place up to ${MAX_ITEMS} stickers and text at once. Remove one to add another.`);
      return false;
    }
    dispatch({ type: 'add', item });
    setSelectedId(item.id);
    return true;
  };

  const removeItem = (id: string) => {
    dispatch({ type: 'remove', id });
    setSelectedId((current) => (current === id ? null : current));
  };

  const editItem = (id: string) => {
    setSelectedId(id);
    setTab('text');
  };

  const flip = async () => {
    const next = await camera.flip();
    if (next) dispatch({ type: 'mirror', on: next === 'user' });
  };

  // Called straight from the tap: the file picker only opens from one.
  const addMedia = () => {
    const target = session;
    void pickFiles('image/*,video/*', false).then(async ([file]) => {
      if (!file || !target) return;
      try {
        await target.setBackdropMedia(file);
        setMediaName(file.name);
        dispatch({ type: 'backdrop', id: 'media' });
      } catch (error) {
        toast(errorMessage(error, "That file couldn't be used as a background."));
      }
    });
  };

  const startPicking = () => {
    if (busy) return;
    setPicking(true);
    setTab(null);
  };

  const cancelPicking = () => {
    setPicking(false);
    setTab('green');
  };

  const picked = (nx: number, ny: number) => {
    const color = session?.sampleColor(nx, ny) ?? null;
    if (!color) {
      toast("Couldn't read that spot. Try again.");
      return;
    }
    dispatch({ type: 'green', patch: { mode: 'color', color } });
    setPicking(false);
    setTab('green');
  };

  const record = () => {
    // A take that began while the screen was being handed back would be dropped with the camera.
    if (leaving) return;
    if (counting !== null) {
      setCounting(null);
      return;
    }
    if (recording) {
      void session?.stopTake();
      return;
    }
    if (prefs.countdown > 0) {
      setTab(null);
      setSelectedId(null);
      setCounting(prefs.countdown);
      return;
    }
    beginTake();
  };

  const deleteLast = async () => {
    if (busy || takesRef.current.length === 0) return;
    if (!(await confirmDialog({ title: 'Delete the last take?', confirm: 'Delete', danger: true }))) return;
    commit(takesRef.current.slice(0, -1));
  };

  const putAway = () => {
    setTab(null);
    setSelectedId(null);
    setPicking(false);
    setCounting(null);
  };

  /** Leaves for the project. The camera screen goes first so its history entry is gone before the project opens. */
  const launch = async (files: File[], speeds?: number[]) => {
    await afterClosing();
    if (!(await startProject(files, { speeds, replace: true }))) setStarting(false);
  };

  /** Hands the screen back to the kit. A take in progress ends first, and its file reaches the kit before the camera goes. */
  const handBack = async (to: CameraKit) => {
    if (leaving) return;
    setLeaving(true);
    putAway();
    await session?.stopTake();
    await afterClosing();
    to.onExit();
  };

  const finish = async () => {
    if (kit) return handBack(kit);
    if (starting || leaving) return;
    setStarting(true);
    putAway();
    await session?.stopTake();
    const list = takesRef.current;
    if (list.length === 0) {
      setStarting(false);
      return;
    }
    await launch(
      list.map((take) => take.file),
      takeSpeeds(list),
    );
  };

  const pickInstead = () => {
    void pickFiles('video/*,image/*').then((files) => {
      if (files.length === 0 || starting || leaving) return;
      setStarting(true);
      putAway();
      void launch(files);
    });
  };

  const leave = async () => {
    setLeaving(true);
    putAway();
    await afterClosing();
    goHome();
  };

  /** Leaves for Home, asking first when there are takes that would be lost. A kit keeps its takes, so it needs no asking. */
  const exit = (): Promise<boolean | undefined> | undefined => {
    if (leaving || starting) return;
    if (kit) {
      void handBack(kit);
      return;
    }
    const count = takesRef.current.length;
    if (count > 0) {
      return confirmDialog({
        title: 'Discard this recording?',
        message: `Your ${plural(count, 'take', 'takes')} won't be saved.`,
        confirm: 'Discard',
        danger: true,
      }).then((ok) => {
        if (!ok) return false;
        void leave();
      });
    }
    void leave();
  };

  /** Each press undoes the innermost thing that is open, and only when nothing is left does it leave. */
  const back = (): boolean | Promise<boolean | undefined> | undefined => {
    if (picking) {
      cancelPicking();
      return false;
    }
    if (counting !== null) {
      setCounting(null);
      return false;
    }
    if (recording) {
      void session?.stopTake();
      return false;
    }
    if (tab !== null) {
      setTab(null);
      return false;
    }
    if (selectedId !== null) {
      setSelectedId(null);
      return false;
    }
    return exit();
  };

  /** The X leaves in one press. Only a pick, a countdown or a take in progress is ended first, since leaving would drop it. */
  const close = () => {
    if (picking || counting !== null || recording) return back();
    return exit();
  };

  useBack(!leaving && !starting, back);

  const recordState: RecordState = recording ? 'recording' : counting !== null ? 'counting' : 'idle';
  const canFinish = takes.length > 0 || recording !== null;
  const timerOn = prefs.countdown > 0 || prefs.stopAfter > 0;
  const timerName = ['Timer', prefs.countdown > 0 && `${prefs.countdown} second countdown`, prefs.stopAfter > 0 && `stops after ${prefs.stopAfter} seconds`].filter(Boolean).join(', ');
  const nextName = takes.length > 0 ? `Next, ${plural(takes.length, 'take', 'takes')}` : 'Next, finish recording';
  const announce = recording ? 'Recording' : counting ? `Recording starts in ${counting}` : takes.length > 0 ? plural(takes.length, 'take', 'takes') : '';

  let tray: ReactNode = null;
  switch (tab) {
    case 'makeup':
      tray = <div className="cam-tray"><MagicMirror value={state.makeup} onApply={(value) => dispatch({ type: 'makeup', value })} /></div>;
      break;
    case 'looks':
      tray = <LooksTray look={state.look} amount={state.lookAmount} onLook={(id) => dispatch({ type: 'look', id })} onAmount={(value) => dispatch({ type: 'lookAmount', value })} />;
      break;
    case 'green':
      tray = (
        <GreenTray
          green={state.green}
          backdrop={state.backdrop}
          cutout={cutout}
          mediaName={mediaName}
          onGreen={(patch) => dispatch({ type: 'green', patch })}
          onBackdrop={(id) => dispatch({ type: 'backdrop', id })}
          onAddMedia={addMedia}
          onPickColor={startPicking}
          pickDisabled={busy}
        />
      );
      break;
    case 'stickers':
      tray = <StickersTray count={state.items.length} onAdd={addItem} />;
      break;
    case 'text':
      tray = (
        <TextTray
          editing={editing}
          draft={draft}
          count={state.items.length}
          onDraft={(patch) => setDraft((current) => ({ ...current, ...patch }))}
          onAdd={addItem}
          onUpdate={(id, patch) => dispatch({ type: 'update', id, patch })}
          onDone={() => {
            setSelectedId(null);
            setTab(null);
          }}
          onTyping={setTyping}
        />
      );
      break;
    case 'frames':
      tray = <FramesTray frame={state.frame} onFrame={(id) => dispatch({ type: 'frame', id })} />;
      break;
    case 'timer':
      tray = <TimerTray prefs={prefs} onPrefs={changePrefs} />;
      break;
    case 'speed':
      tray = <SpeedTray speed={speed} onSpeed={setSpeed} />;
      break;
    case 'options':
      tray = (
        <OptionsTray
          camera={state.camera}
          options={camera.cameraOptions}
          onCamera={(patch) => dispatch({ type: 'camera', patch })}
          onOption={(key, value) => void camera.setCameraOption(key, value)}
        />
      );
      break;
  }

  return (
    <div className="cam">
      <div className="cam-stage">
        <div className="cam-view" ref={host} />
        {ready && (
          <Stage
            quads={camera.quads}
            items={state.items}
            selectedId={selectedId}
            picking={picking}
            zoom={state.camera.zoom}
            onSelect={setSelectedId}
            onRaise={(id) => dispatch({ type: 'raise', id })}
            onUpdate={(id, patch) => dispatch({ type: 'update', id, patch })}
            onRemove={removeItem}
            onEdit={editItem}
            onTapEmpty={() => setTab(null)}
            onPick={picked}
            onCameraZoom={(zoom) => dispatch({ type: 'camera', patch: { zoom } })}
          />
        )}
      </div>

      {!ready && !problem && (
        <div className="cam-opening" role="status">
          <span>Opening the camera…</span>
          <Progress value={null} label="Opening the camera" />
        </div>
      )}

      {problem && (
        <div className="cam-problem" role="alert">
          <VideoOff size={40} aria-hidden />
          <h1>{problem.title}</h1>
          <p>{problem.message}</p>
          <div className="cam-problem-actions">
            {problem.retry && (
              <button type="button" className="primary-btn" onClick={camera.retry}>
                Try again
              </button>
            )}
            {kit ? (
              <button type="button" className="secondary-btn" onClick={() => void close()}>
                Close the camera
              </button>
            ) : (
              <button type="button" className="secondary-btn" onClick={pickInstead}>
                Pick a video instead
              </button>
            )}
            {takes.length > 0 && (
              <button type="button" className="secondary-btn" onClick={() => void finish()}>
                Use your {plural(takes.length, 'take', 'takes')}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="cam-ui" data-typing={(typing && tab === 'text') || undefined}>
        <header className="cam-top">
          {!problem && !kit && <TakeBar takes={takes} recording={recording} />}
          <div className="cam-top-row">
            <button type="button" className="cam-close" aria-label="Close the camera" onClick={() => void close()}>
              <X size={22} aria-hidden />
            </button>
            {!problem && <Readout takes={takes} recording={recording} />}
          </div>
          {!problem && !picking && KitTop && <KitTop recording={recording} counting={counting !== null} />}
        </header>

        {!problem && !bigTray && !picking && (
          <div className="cam-rail">
            {camera.canFlip && <RailButton icon={<SwitchCamera size={22} />} label="Flip" name="Switch camera" onClick={() => void flip()} />}
            <RailButton
              icon={<SlidersHorizontal size={22} />}
              label="Options"
              name="Camera options"
              onClick={() => openTab('options')}
            />
            {!kit && (
              <RailButton
                icon={<Gauge size={22} />}
                label={speed === 1 ? 'Speed' : formatSpeed(speed)}
                name={`Speed, ${formatSpeed(speed)}`}
                on={speed !== 1}
                expanded={tab === 'speed'}
                disabled={busy}
                onClick={() => openTab('speed')}
              />
            )}
            <RailButton
              icon={<Timer size={22} />}
              label={prefs.countdown > 0 ? `${prefs.countdown}s` : 'Timer'}
              name={timerName}
              on={timerOn}
              expanded={tab === 'timer'}
              disabled={busy}
              onClick={() => openTab('timer')}
            />
            {camera.canTorch && (
              <RailButton
                icon={camera.torch ? <Flashlight size={22} /> : <FlashlightOff size={22} />}
                label="Flash"
                name="Flash"
                pressed={camera.torch}
                onClick={() => void camera.toggleTorch()}
              />
            )}
            <RailButton icon={<FlipHorizontal2 size={22} />} label="Mirror" name="Mirror the picture" pressed={state.mirror} onClick={() => dispatch({ type: 'mirror', on: !state.mirror })} />
          </div>
        )}

        {counting !== null && counting > 0 && (
          <div className="cam-count" key={counting} aria-hidden>
            {counting}
          </div>
        )}

        {!problem && (
          <div className="cam-bottom">
            {picking ? (
              <div className="cam-pick">
                <span>Tap the color you want to remove.</span>
                <button type="button" className="text-btn" onClick={cancelPicking}>
                  Cancel
                </button>
              </div>
            ) : (
              <>
                {KitStrip && <KitStrip recording={recording} counting={counting !== null} />}
                {tray && (
                  <div id={TRAY_ID} className="cam-tray-wrap">
                    {tray}
                  </div>
                )}
                <nav className="cam-tabs" aria-label="Effects">
                  {TABS.map(({ id, label, icon }) => (
                    <TabButton key={id} icon={icon} label={label} open={tab === id} onClick={() => openTab(id)} />
                  ))}
                </nav>
                <div className="cam-controls">
                  {kit ? (
                    <span />
                  ) : (
                    <button type="button" className="cam-side" aria-label="Delete the last take" disabled={busy || takes.length === 0} onClick={() => void deleteLast()}>
                      <Undo2 size={22} aria-hidden />
                    </button>
                  )}
                  <RecordButton state={recordState} disabled={!ready || starting} onClick={record} />
                  {kit ? (
                    <button type="button" className="cam-next" aria-label={kit.doneLabel} disabled={leaving} onClick={() => void finish()}>
                      <span>{kit.doneLabel}</span>
                      <Check size={20} aria-hidden />
                    </button>
                  ) : (
                    <button type="button" className="cam-next" aria-label={nextName} disabled={!canFinish || starting} onClick={() => void finish()}>
                      <span>Next</span>
                      {takes.length > 0 && (
                        <b className="cam-badge" aria-hidden>
                          {takes.length}
                        </b>
                      )}
                      <Check size={20} aria-hidden />
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {starting && (
        <div className="cam-busy" role="status">
          <span>Creating your project…</span>
          <Progress value={null} label="Creating your project" />
        </div>
      )}

      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}
