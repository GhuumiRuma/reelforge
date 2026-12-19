import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { initialLiveState, pictureOf, type LivePicture } from '../../engine/camera/state';
import { goHome } from '../../lib/navigation/route';
import { Camera } from '../../ui/camera/Camera';
import type { CameraKit, CameraKitLook } from '../../ui/camera/kit';
import { Progress, SheetUnderProvider } from '../../ui/shared/common';
import { NewsroomProvider, type NewsroomActions } from './context';
import { Desk } from './Desk';
import { GraphicsSheet } from './graphics/GraphicsSheet';
import { newsroomKit } from './recording/newsroomKit';
import { PrompterSheet } from './prompter/PrompterSheet';
import { ReviewSheet } from './recording/ReviewSheet';
import { ScriptsSheet } from './scripts/ScriptsSheet';
import { StorySheet } from './scripts/StorySheet';
import { activeStory, useNewsroom } from './store';
import { TypesSheet } from './scripts/TypesSheet';
import { useOverlays } from './graphics/useOverlays';
import './newsroom.css';

type Mode = 'desk' | 'camera';

/** A sheet that is open: which one, and the story or script it is about when it is about one. */
interface Layer {
  key: number;
  kind: 'story' | 'scripts' | 'types' | 'review' | 'prompter' | 'graphics';
  id?: string;
}

interface LayerSheetProps {
  layer: Layer;
  under: boolean;
  compact: boolean;
  close: (key: number) => void;
}

function LayerSheet({ layer, under, compact, close }: LayerSheetProps) {
  const { key, kind, id } = layer;
  const onClose = useCallback(() => close(key), [close, key]);
  return (
    // a sheet under another stays mounted, with its words and its place in the back stack, but is neither seen nor reached
    <SheetUnderProvider value={under}>
      {kind === 'story' && id && <StorySheet storyId={id} compact={compact} onClose={onClose} />}
      {kind === 'review' && id && <ReviewSheet storyId={id} compact={compact} onClose={onClose} />}
      {kind === 'scripts' && <ScriptsSheet scriptId={id} onClose={onClose} />}
      {kind === 'types' && <TypesSheet onClose={onClose} />}
      {kind === 'prompter' && <PrompterSheet onClose={onClose} />}
      {kind === 'graphics' && <GraphicsSheet live={compact} onClose={onClose} />}
    </SheetUnderProvider>
  );
}

/**
 * The Newsroom: a desk to plan the show on, and the camera to record each story on.
 *
 * The camera is the app's own, fitted with the teleprompter and the stories. It takes the whole screen in place of the
 * desk, so the desk can't be scrolled behind it, and it hands the screen back when it closes. The sheets are drawn
 * here, outside the camera, because the camera is a layer of its own and a sheet inside it would be drawn under it.
 * A sheet can open another (a story its script), so they are kept as a stack, the last on top.
 */
export function NewsroomScreen() {
  const status = useNewsroom((s) => s.status);
  const problem = useNewsroom((s) => s.problem);
  const [mode, setMode] = useState<Mode>('desk');
  const [layers, setLayers] = useState<Layer[]>([]);
  // how the camera's picture is set, for saving a look; null until the camera has opened
  const picture = useRef<LivePicture | null>(null);
  const [lookRequest, setLookRequest] = useState<CameraKitLook | null>(null);
  const scrolled = useRef(0);
  const keys = useRef(0);
  const overlays = useOverlays();

  useEffect(() => {
    void useNewsroom.getState().load();
  }, []);

  // the sheets go with the camera: a compact one, like the teleprompter's, can be left open under its Done button
  const base = useMemo(
    () =>
      newsroomKit(
        () => {
          picture.current = null;
          setLookRequest(null);
          setLayers([]);
          setMode('desk');
        },
        (now) => {
          picture.current = now;
        },
      ),
    [],
  );
  // what the camera is given changes with the story and its graphics. The parts and the callbacks are always base's own
  const kit = useMemo<CameraKit>(
    () => ({
      ...base,
      // the graphics a take is filed under are the ones it began with, so the sheet that sets them gives way to it
      onBegin: () => {
        base.onBegin?.();
        setLayers((all) => (all.some((l) => l.kind === 'graphics') ? all.filter((l) => l.kind !== 'graphics') : all));
      },
      overlays,
      look: lookRequest,
    }),
    [base, overlays, lookRequest],
  );
  const open = useCallback((kind: Layer['kind'], id?: string) => {
    const key = ++keys.current;
    setLayers((all) => (all.some((l) => l.kind === kind && l.id === id) ? all : [...all, { key, kind, id }]));
  }, []);
  const close = useCallback((key: number) => setLayers((all) => all.filter((l) => l.key !== key)), []);
  const applyLook = useCallback((id: string | null) => {
    const found = id === null ? pictureOf(initialLiveState()) : useNewsroom.getState().looks.find((l) => l.id === id)?.picture;
    // a look that is gone, as after an undo, leaves the picture as it is
    if (found) setLookRequest({ picture: found });
  }, []);
  const actions = useMemo<NewsroomActions>(
    () => ({
      editStory: (id) => {
        useNewsroom.getState().selectStory(id);
        open('story', id);
      },
      editScript: (id) => open('scripts', id),
      reviewStory: (id) => open('review', id),
      openPrompter: () => open('prompter'),
      manageTypes: () => open('types'),
      openGraphics: () => open('graphics'),
      applyLook,
      currentPicture: () => picture.current,
    }),
    [open, applyLook],
  );

  // a story that has a look is filmed in it. One that doesn't leaves the camera as it was, so a run of stories shares a setup
  const storyId = useNewsroom((s) => s.storyId);
  const lookId = useNewsroom((s) => activeStory(s)?.lookId ?? null);
  useEffect(() => {
    if (mode === 'camera' && lookId) applyLook(lookId);
  }, [mode, storyId, lookId, applyLook]);

  const record = () => {
    scrolled.current = window.scrollY;
    setMode('camera');
  };

  // the desk is built again when the camera closes, so it is put back where it was
  useLayoutEffect(() => {
    if (mode === 'desk') window.scrollTo(0, scrolled.current);
  }, [mode]);

  const ready = status === 'ready';

  return (
    <NewsroomProvider value={actions}>
      {ready && mode === 'camera' ? (
        <Camera kit={kit} />
      ) : (
        <main className="studio">
          <header className="studio-head">
            <button type="button" className="icon-btn" aria-label="Back" onClick={goHome}>
              <ArrowLeft size={22} aria-hidden />
            </button>
            <h1>Newsroom</h1>
          </header>
          {ready && (
            <>
              {problem && (
                <p className="note" role="status">
                  {problem}
                </p>
              )}
              <Desk onRecord={record} />
            </>
          )}
          {status === 'failed' && (
            <div className="notice" role="alert">
              <div className="body">
                <b>The Newsroom didn’t open</b>
                <p>{problem}</p>
                <div className="notice-actions">
                  <button type="button" className="text-btn accent" onClick={() => void useNewsroom.getState().load()}>
                    Try again
                  </button>
                </div>
              </div>
            </div>
          )}
          {!ready && status !== 'failed' && <Progress value={null} label="Opening the Newsroom" />}
        </main>
      )}
      {ready &&
        layers.map((layer, i) => <LayerSheet key={layer.key} layer={layer} under={i < layers.length - 1} compact={mode === 'camera'} close={close} />)}
    </NewsroomProvider>
  );
}
